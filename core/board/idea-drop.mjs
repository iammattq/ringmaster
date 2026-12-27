// Drop (T1028): the designer's Drop deletes an idea, or one study of a bigger one, for good. This file says what a Drop reaches
// (dropList), reading only. Nothing here is guessed: a file goes only when it is named by the idea's own records, lies directly
// in the folder it should, and no other record names it.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { stateFor } from "../paths.mjs";
import { readJson, withQueueLock, writeState } from "../queue-lib.mjs";
import { chatOf, isLive, runsOf } from "../discovery.mjs";
import { savedBefore } from "../idea-folder.mjs";
import { readSaves } from "../knowledge.mjs";
import { nameProblem, pageRecord, previewBases, previewsDir } from "../previews.mjs";
import { opensStudy, sidesOf } from "./idea-extras.mjs";
import { joinedInto, joinsOf } from "./idea-joins.mjs";
import { idWord, namesIdea } from "./ideas.mjs";
import { DROP_ASKS, dropTasks } from "./drop-words.mjs";
import { readBoard } from "./normalize.mjs";
import { parkRefusal } from "./park-rule.mjs";
import { marksOf, rootId } from "./questions.mjs";

export { DROP_ASKS, dropTasks, dropWords } from "./drop-words.mjs";

const list = (f) => { const v = readJson(f, []); return Array.isArray(v) ? v : []; };
const record = (f) => { const v = readJson(f, {}); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; };
const uniq = (xs) => [...new Set(xs)];
const CARD = /^[A-Z]{1,4}\d+[a-z]?$/, IMAGE = /attachments\/([a-z0-9-]+\.(?:png|jpg|webp|svg|mp4|mov|webm|txt|md))(?![a-z0-9.])/g;

/** Why `id` can't be an idea's, or "": a chat's Q number, a To do note's code, or study:<page>. */
export function idProblem(id) {
  if (typeof id !== "string" || !id) return "a drop needs an idea";
  if (id.startsWith("study:")) return nameProblem(id.slice(6)) && `${JSON.stringify(id)} isn't an idea`;
  return /^Q\d+$/.test(id) || CARD.test(id) ? "" : `${JSON.stringify(id)} isn't an idea`;
}

/**
 * The path of `name` directly in folder `sub` of `root`, or "" when it isn't there. Throws for a name with a slash or "..", and for
 * a link, itself or the folder it is in: a delete never follows one out of the idea's own files.
 */
export function ownPath(root, sub, name) {
  if (typeof name !== "string" || !/^[A-Za-z0-9.][A-Za-z0-9._-]*$/.test(name) || name === "." || name.includes("..")) throw new Error(`${JSON.stringify(name)} isn't a file of an idea's`);
  let base;
  try { base = fs.realpathSync(root); } catch { return ""; }
  for (const part of [...(sub ? sub.split("/") : []), name]) {
    base = path.join(base, part);
    let st;
    try { st = fs.lstatSync(base); } catch { return ""; }
    if (st.isSymbolicLink()) throw new Error(`${base} is a link: not following it`);
  }
  return base;
}

/** The text files of a data folder that could name an attachment, the lists that only pass one on (the bell, the presses) aside. */
function textFiles(data) {
  const out = [], PASSING = new Set(["bell.jsonl", "answer-presses.jsonl"]);
  const add = (dir, deep) => {
    let entries;
    try { entries = fs.readdirSync(path.join(data, dir), { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) { if (deep) add(rel, true); } else if (e.isFile() && /\.(json|jsonl|md|txt)$/.test(e.name) && !PASSING.has(rel)) out.push(rel);
    }
  };
  add("", false);
  add("tasks", false); add("tasks/reports", false);
  for (const d of ["inbox", "card-chats", "specs", "knowledge", "handoffs"]) add(d, true);
  return out;
}

const imagesIn = (text) => [...String(text).matchAll(IMAGE)].map(m => m[1]);
const countOf = (names) => { const n = new Map(); for (const x of names) n.set(x, (n.get(x) ?? 0) + 1); return n; };

/** The words of the cards `ids` that board-ids.json numbers by (a Queued line's whole text), but any another record or person still has. */
export function numberedTexts(p, ids) {
  const cards = [...[p.todo, p.next, p.taken, p.data + "/unqueued.json"].flatMap(list), ...Object.values(marksOf(p)).flatMap(m => (Array.isArray(m?.cards) ? m.cards : []))].filter(c => typeof c?.text === "string");
  const others = new Set([...cards.filter(c => !ids.has(c.id)).map(c => c.text), ...(readBoard(p.board).people ?? []).flatMap(x => x.next ?? [])]);
  return new Set(cards.filter(c => ids.has(c.id) && !others.has(c.text)).map(c => c.text));
}

/** What of the designer's words and records is the idea's own, per file of the data folder: { [file]: records }. */
function ownRecords(p, { turns, sides, notes, cards, items }) {
  const q = record(p.queue), answers = record(p.questionAnswers), given = record(p.answers), pictures = record(p.answerImages);
  const pick = (all, ids) => Object.entries(all).filter(([k]) => ids.includes(k));
  const mine = (f) => list(f).filter(t => cards.includes(t?.id) || notes.includes(t?.id));
  const chats = Object.fromEntries(cards.map(c => {
    let text = "";
    try { text = fs.readFileSync(ownPath(p.data, "card-chats", `${c}.jsonl`) || "/dev/null", "utf8"); } catch { /* a link: not the idea's */ }
    return [`card-chats/${c}.jsonl`, text];
  }));
  const spoken = [...turns, ...sides], numbered = numberedTexts(p, new Set([...cards, ...notes]));
  return {
    "board-ids.json": Object.keys(record(p.ids).queued ?? {}).filter(t => numbered.has(t)),
    "questions.json": list(p.questions).filter(x => turns.includes(x.id)),
    "question-answers.json": Object.entries(answers).filter(([k]) => spoken.includes(k) || turns.some(t => k.startsWith(`${t}-R`))),
    "todo.json": mine(p.todo), "next.json": mine(p.next), "taken.json": mine(p.taken), "unqueued.json": mine(p.data + "/unqueued.json"),
    "decisions.json": [...(q.look ?? []), ...(q.decide ?? [])].filter(x => items.includes(x.id)),
    "decisions-answers.json": pick(given, items), "decisions-answer-images.json": pick(pictures, items),
    ...chats,
  };
}

/** Those of `images` that no record of the data folder names any more: what a Drop may delete once its records have gone. */
export function unnamedImages(p, images) {
  if (!images.length) return [];
  const named = new Set(textFiles(p.data).flatMap(rel => { try { return imagesIn(fs.readFileSync(path.join(p.data, rel), "utf8")); } catch { return []; } }));
  return images.filter(n => !named.has(n));
}

/**
 * Everything a Drop of `idea` (as ideasOf lists it, with its `tasks` and `studies`) reaches, or of the one study `study` of it. Reads
 * only. `ideas`: every idea on the board, to tell what another one has too. `error`: why this can't be dropped as asked.
 *
 *   id, study      what was asked; `whole`: the idea goes, chat and all (also when `study` is all the idea has)
 *   tasks          the cards that refuse the Drop: work in the app (T1028)
 *   studies        the studies that go: { name, title, card?, page?, making?, stays? }, `stays` a page left where it lies: "own", in the
 *                  project's own folder, or "unknown", with no record that it's this project's
 *   under          the studies made from the one dropped alone; they stay on the idea
 *   turns, sides   the chat's questions, and its side threads' (Q numbers)
 *   notes, aside   its To do notes, and its cards put aside with a Park and not queued since
 *   kept           its study cards another study came from too: the card, its chat and its open asks stay until the last one goes
 *   queued, items  its study cards in Queued, and the looks and decides open on it
 *   asks           the open looks and decides only tied to it by their title or branch, { id, title }: they stay in For you
 *   images         its attachments nothing else names; `shared`: those another record names, which stay until the last goes
 *   runs           what a discovery worker is making of it now (T1042), { name, title }: stopped first
 *   folder         what goes of the idea's own folder, { idea, piece }: all of it with no piece; none for what no worker made
 *                  (`folders`: those of the chats joined to it, T1031)
 *   joined         the ideas and decides joined to it, { id, kind, name? }: they go with it, but for a decide, which stays on record
 *   saved          whether git's history keeps a copy of that, which no deletion takes out
 *   key            what the confirm is bound to: it changes when a task, study, message, answer, note or open item does
 */
export function dropList(p, idea, { study = "", dir = previewsDir(), ideas } = {}) {
  const bad = idProblem(idea?.id) || (study && nameProblem(study));
  if (bad) return { error: bad };
  const all = idea.studies ?? [], one = study && all.find(s => s.name === study);
  if (study && !one) return { error: `${study} isn't a study on this idea any more` };
  // a study alone when the idea has more on it than that study and the chat (T1026), or a worker made something in that chat
  // (T1042); an idea's own first study is the idea
  const byWorker = runsOf(p);
  const whole = !one || idea.id === `study:${one.name}` || (!byWorker.some(r => chatOf(r) === idea.id) && all.length === 1 && !idea.cards.some(c => c !== one.card && !one.cards?.includes(c)));
  const going = whole ? all : [one], marks = marksOf(p), mark = whole ? marks[idea.id] ?? {} : {};
  const others = ideas.filter(i => i.id !== idea.id && !i.of), theirs = new Set([...all.filter(s => !going.includes(s)), ...others.flatMap(i => i.studies ?? [])].map(s => s.card).concat(others.flatMap(i => i.cards ?? [])));
  const made = uniq(going.map(s => s.card).filter(Boolean)), kept = made.filter(c => theirs.has(c)), cards = made.filter(c => !theirs.has(c)), saved = new Set(list(p.todo).map(t => t.id));
  const notes = (whole ? [...idea.cards, ...(idea.from === "todo" ? [idea.id] : []), ...(idea.note ? [idea.note] : [])] : one.notes ?? []).filter(c => saved.has(c) && !made.includes(c) && (c === idea.id || !theirs.has(c)));
  const live = new Set([p.next, p.taken].flatMap(list).map(t => t.id));
  const aside = (Array.isArray(mark.cards) ? uniq(mark.cards.map(c => c?.id).filter(Boolean)) : []).filter(c => !live.has(c) && !theirs.has(c) && !made.includes(c) && !notes.includes(c));
  const turns = whole ? list(p.questions).filter(q => rootId(q) === idea.id).map(q => q.id) : [];
  const sides = whole ? sidesOf(mark).flatMap(s => [s.id, ...s.turns.map(t => t.id)]) : [];

  const joins = whole ? joinedInto(joinsOf(p), idea.id) : [], joined = joins.map(j => ({ id: j.from, kind: j.kind, ...(j.name ? { name: j.name } : {}) }));

  // an open look or decide: by its own id, by the page it shows, or the pair of one that is
  const q = record(p.queue), given = record(p.answers), asked = [...(q.look ?? []), ...(q.decide ?? [])].filter(x => x?.id && !(x.id in given));
  // (the chats joined to it are it: what names one of them names this, T1031)
  const chats = whole ? [idea.id, ...joins.map(j => j.from)].filter(x => /^Q\d+$/.test(x)) : [];
  const words = [...cards, ...aside, ...chats].map(idWord);
  // (T7's looks aren't T7b's, when that is a card of its own)
  const known = new Set([p.todo, p.next, p.taken, p.data + "/unqueued.json"].flatMap(list).map(t => t.id));
  const other = (x) => { const c = /^[A-Z]+-([A-Z]+\d+[a-z])/.exec(String(x.id))?.[1]; return !!c && known.has(c) && !cards.includes(c) && !aside.includes(c); };
  // (a look at another site's page whose address has the same word in it isn't at the study)
  const shows = (x, s) => s.page && opensStudy(x.link, s.name) && (x.study === true || previewBases().some(b => String(x.link).startsWith(b)));
  const direct = asked.filter(x => (words.some(w => w.test(String(x.id))) && !other(x)) || going.some(s => shows(x, s)));
  const items = uniq([...direct, ...direct.flatMap(x => asked.filter(y => y.id === x.for || y.for === x.id))].map(x => x.id));

  const codes = [...cards, ...aside, ...notes, ...chats, ...(whole ? [idea.id] : [])].filter(c => !c.startsWith("study:"));
  const asks = asked.filter(x => !items.includes(x.id) && (codes.some(c => namesIdea(x, c)) || joined.some(j => j.id === x.id))).map(x => ({ id: x.id, title: String(x.title ?? x.id) }));

  const own = { ...ownRecords(p, { turns, sides, notes, cards: [...cards, ...aside], items }), ...(joins.length ? { "idea-joins.json": joins } : {}) };
  const markText = Object.keys(mark).length ? JSON.stringify(mark) : ""; // the whole mark goes, its side threads and the cards it put aside in it
  const names = uniq(imagesIn(Object.values(own).map(v => (typeof v === "string" ? v : JSON.stringify(v))).join("\n") + markText));
  const shared = names.length ? names.filter(n => {
    for (const rel of textFiles(p.data)) {
      let text = "";
      try { text = fs.readFileSync(path.join(p.data, rel), "utf8"); } catch { continue; }
      if (!text.includes(n)) continue;
      const mine = rel === "ideas.json" ? markText : typeof own[rel] === "string" ? own[rel] : JSON.stringify(own[rel] ?? "");
      if ((countOf(imagesIn(text)).get(n) ?? 0) > (countOf(imagesIn(mine)).get(n) ?? 0)) return true;
    }
    return false;
  }) : [];

  const studies = going.map(s => ({
    name: s.name, title: s.title, ...(s.card ? { card: s.card } : {}), ...(s.page ? { page: true } : {}), ...(s.making ? { making: true } : {}),
    ...(!s.page ? {} : s.source ? { stays: "own" } : pageRecord(s.name, dir)?.project !== p.name ? { stays: "unknown" } : {}),
  }));
  const of = whole && !idea.id.startsWith("study:") ? { idea: idea.id } : byWorker.find(r => r.name === going[0]?.name);
  const folder = of && { idea: of.idea, piece: of.piece ?? "" };
  const runs = byWorker.filter(r => folder && isLive(r) && (folder.piece ? r.idea === folder.idea && r.piece === folder.piece : chatOf(r) === folder.idea)).map(r => ({ name: r.name, title: r.title }));
  const folders = folder && !folder.piece ? joins.filter(j => j.kind === "chat").map(j => j.from) : [];
  const inGit = !!folder && (savedBefore(p, folder.idea, folder.piece) || folders.some(id => savedBefore(p, id)));
  const out = {
    id: idea.id, ...(one ? { study: one.name } : {}), whole, title: whole ? idea.name ?? idea.title : one.title, chat: turns.length > 0,
    tasks: whole ? idea.tasks ?? [] : one.tasks ?? [], studies, under: whole ? [] : all.filter(s => s.of === one.name).map(s => ({ name: s.name, title: s.title, ...(s.card ? { card: s.card } : {}) })),
    turns, sides, notes, aside,
    cards, kept, queued: list(p.next).filter(t => cards.includes(t.id)).map(t => t.id), items, asks,
    images: names.filter(n => !shared.includes(n)), shared, ...(runs.length ? { runs } : {}), ...(folder ? { folder } : {}), ...(folders.length ? { folders } : {}), ...(joined.length ? { joined } : {}), ...(inGit ? { saved: true } : {}),
  };
  const answers = own["question-answers.json"].map(([k, a]) => [k, a?.at ?? ""]);
  const bound = [out.id, out.study ?? "", whole, out.tasks, studies, out.under.map(s => s.name), turns, sides, notes, aside, out.queued, items, answers, kept, asks.map(a => a.id), runs.map(r => r.name), inGit, ...(joined.length ? [joined.map(j => j.id)] : [])];
  return { ...out, key: crypto.createHash("sha256").update(JSON.stringify(bound)).digest("hex").slice(0, 32) };
}

/** Drop is the designer's own press on the board, never an agent's, an option's or a command's. */
export const DROP_ON_BOARD = "Only the designer drops an idea, on the board";
export const DROP_CHANGED = "Something on it changed since you were asked, so nothing was dropped: look at what goes now";

/**
 * What the Drop of idea `id` (or of its one study `study`) would delete now, as the confirm asks it: { list }, or { error } when it
 * can't be dropped at all. `ideas` as readState lists them.
 */
export function askDrop(p, ideas, { id, study = "" }, opts = {}) {
  if (typeof study !== "string") return { error: "That isn't a study" };
  const bad = idProblem(id);
  if (bad) return { error: bad };
  const idea = (ideas ?? []).find(i => i.id === id);
  if (!idea || idea.of) return { error: `no idea ${id} on this board` };
  const settled = parkRefusal({ id, state: idea.state, dropped: !!idea.dropped, aside: !!idea.aside }, "no");
  if (settled) return { error: settled };
  if (dropping(p, id)) return { error: `${id} is being dropped already` };
  const list = dropList(p, idea, { ...opts, study, ideas });
  if (list.error) return { error: list.error };
  // a knowledge page the designer saved from it is on its way to main by that record
  const saves = readSaves(p), saving = list.turns.find(t => saves[t] && !saves[t].saved && !saves[t].error);
  if (saving) return { error: `A knowledge page from it (${saving}) is still being saved: drop it once that is in` };
  return list.tasks.length ? { error: dropTasks(list) } : { list };
}

/** The same for a press, which carries `confirm`, the key of the list the designer was shown: { list } to delete, or { error }. */
export function checkDrop(p, ideas, a, { designer = false, ...opts } = {}) {
  if (!designer) return { error: DROP_ON_BOARD };
  const r = askDrop(p, ideas, { id: a.id, study: a.study }, opts);
  if (r.error) return r;
  if (typeof a.confirm !== "string" || !a.confirm) return { error: DROP_ASKS };
  return a.confirm === r.list.key ? r : { error: DROP_CHANGED };
}

/** The Drops not finished yet, in the state folder: { uid, id, study?, at, list, step }. One is gone from here once everything is. */
export const dropsFile = (name) => stateFor(name) + "/drops.json";
export const dropsOf = (p) => list(dropsFile(p.name)).filter(d => d?.uid && d.list?.id);
/** What the page shows of them, by idea: { study?, at, why? }, `why` when it failed and nothing was deleted. */
export const dropsShown = (p) => Object.fromEntries(dropsOf(p).map(d => [d.id, { ...(d.study ? { study: d.study } : {}), at: d.at, ...(d.failed ? { why: d.failed.why } : {}) }]));
/** Takes a failed Drop's notice off idea `id`: the designer kept it. */
export const keepAfter = (p, id) => withQueueLock(p.data, () => {
  const all = dropsOf(p), left = all.filter(d => d.id !== id || !d.failed);
  if (left.length < all.length) writeState(stateFor(p.name), "drops.json", left);
  return "";
});
/** Whether idea `id` is being dropped now, whole or one study of it. */
export const dropping = (p, id) => dropsOf(p).some(d => d.id === id && !d.failed);

/** Takes the Drop of what `l` lists (askDrop's): kept first, so that a board that stops now goes on with it. Returns "" or why not. */
export function startDrop(p, l, at = new Date().toISOString()) {
  return withQueueLock(p.data, () => {
    if (dropping(p, l.id)) return `${l.id} is being dropped already`;
    writeState(stateFor(p.name), "drops.json", [...dropsOf(p).filter(d => d.id !== l.id), { uid: crypto.randomUUID(), id: l.id, ...(l.whole ? {} : { study: l.study }), at, list: l, step: "stop" }]);
    return "";
  });
}
