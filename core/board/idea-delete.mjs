// The delete behind a Drop (T1028): what idea-drop.mjs listed and the designer confirmed goes, for good. A Drop is kept in the
// state folder's drops.json until all of it is gone, so a board that stops partway goes on from the step it was on; every step
// can be run again and ends the same.
//
//   stop     a study being made is stopped by the board's own Stop. Until it has, nothing is deleted; if it can't be, the Drop fails
//   record   the one line that is kept (previews.mjs droppedFile): from here on nothing late is written back
//   answers  an answer being written is cancelled
//   board    queued study cards, open looks and open decides come off, and the PM is rung once
//   words    the chat, its answers, images, summary, marks, card chats
//   folder   the idea's own folder and its workers' files (T1042), the deletion committed where git has the folder
//   pages    the study pages, earlier rounds in them; one in the project's own folder is only unlisted (its `stays` in the record)
import fs from "node:fs";
import path from "node:path";
import { withAnswerLock } from "../answer-lock.mjs";
import { offBoard } from "../answer.mjs";
import { asksFile, sessionsFile, tasksFile, withLock } from "../asker.mjs";
import { readsFile, sentFile, streamFile } from "../card-chat.mjs";
import { memberState, stopMember } from "../card-note.mjs";
import { forgetWork, stopFor } from "../discovery.mjs";
import { eraseIdea } from "../idea-folder.mjs";
import { summariesFile } from "../idea-summary.mjs";
import { savesFile } from "../knowledge.mjs";
import { eventsFile } from "../metrics-events.mjs";
import { stateFor } from "../paths.mjs";
import { droppedFile, forgetStudy, previewBases, previewsDir, readDropped } from "../previews.mjs";
import { pmLogFile } from "../pm-log.mjs";
import { proc } from "../proc.mjs";
import { readJson, withQueueLock, writeJson, writeState } from "../queue-lib.mjs";
import { bell, bellFile } from "./actions.mjs";
import { DROP_CHANGED, dropList, dropsOf, dropTasks, numberedTexts, ownPath, unnamedImages } from "./idea-drop.mjs";
import { forgetJoins } from "./idea-join.mjs";
import { idWord } from "./ideas.mjs";
import { ideasFile, marksOf } from "./questions.mjs";
import { readState } from "./state.mjs";

/** How long a study may take to stop before the Drop gives up, and how long a stop is given to be read. */
export const STOP_MS = 10 * 60_000, SETTLE_MS = 5_000;
/** How long after an error (a file in use, a lock held) a Drop is tried again. */
const AGAIN_MS = 30_000;
const STEPS = ["stop", "record", "answers", "board", "words", "folder", "pages"];

const list = (f) => { const v = readJson(f, []); return Array.isArray(v) ? v : []; };
const record = (f) => { const v = readJson(f, {}); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; };
const without = (all, gone) => Object.fromEntries(Object.entries(all).filter(([k]) => !gone(k)));
/** Writes `next` over `was` only when something went. */
const keep = (file, was, next) => { if (JSON.stringify(was) !== JSON.stringify(next)) writeJson(file, next); };

/** Changes the kept entry of Drop `uid`, or takes it out (`next` null). */
function save(p, uid, next) {
  withQueueLock(p.data, () => {
    const all = dropsOf(p);
    writeState(stateFor(p.name), "drops.json", next ? all.map(d => (d.uid === uid ? next : d)) : all.filter(d => d.uid !== uid));
  });
}

/** The ids whose records go: the chat's questions, side threads, notes, study cards and tasks put aside; never the idea's for one study alone. */
const idsOf = (l) => new Set([...l.turns, ...l.sides, ...l.notes, ...l.cards, ...l.aside, ...(l.whole && !l.id.startsWith("study:") ? [l.id] : [])]);

/** Stops what is being made of `l`: "" once nothing is, { wait } while it stops, { failed } when it can't be. */
function stopMaking(p, entry, l, deps, now) {
  const told = { ...entry.told };
  let waits = false;
  // a discovery worker (T1042) is stopped and seen gone here and now
  const no = l.folder ? stopFor(p, l.folder.idea, "It was dropped.", { ...(l.folder.piece ? { name: l.study ?? l.id.slice("study:".length) } : {}), ...deps.stop }) : "";
  if (no) return { failed: no, told };
  for (const s of l.studies.filter(x => x.making)) {
    const name = `“${s.title}” (${s.card})`, at = s.card ? (deps.memberState ?? memberState)(p, s.card) : { member: null };
    if (!at.member) return { failed: `${name} is being started and nobody is on it yet, so it couldn't be stopped`, told };
    if (at.state === "exited" || at.state === "none") continue; // nothing of it runs
    if (!at.onCard) return { failed: `${name} couldn't be stopped: the board can't tell what ${at.member} is on now`, told };
    if (!told[s.card]) {
      // (its own card's code alone: these words stay in the member's inbox)
      const no = stopMember(p, s.card, l.kept.includes(s.card)
        ? `The designer dropped the study being made for ${s.card}, and it is being deleted. Stop work on it now and publish nothing more for it. The card stays: another study came from it.`
        : `The designer dropped ${s.card}, and what was made for it is being deleted. Stop work on it now and publish nothing more for it.`, { state: at, ...(deps.reply ? { reply: deps.reply } : {}) });
      if (no) return { failed: `${name} couldn't be stopped. ${no}`, told };
      told[s.card] = now;
      waits = true;
    } else if (at.state === "working") {
      if (now - told[s.card] > STOP_MS) return { failed: `${name} is still being made ${Math.round(STOP_MS / 60_000)} minutes after ${at.member} was told to stop`, told };
      waits = true;
    } else if (now - told[s.card] < SETTLE_MS) waits = true; // idle before it has read the stop
  }
  return waits ? { wait: true, told } : { told };
}

/** Whether list `now` has something the designer wasn't shown in `was`: a study's page coming up under its card isn't. */
function added(was, now) {
  const new_ = (k) => now[k].some(x => !was[k].includes(x)), known = new Set([...was.studies.flatMap(s => [s.name, s.card].filter(Boolean)), ...(was.runs ?? []).map(r => r.name)]);
  return ["tasks", "cards", "turns", "sides", "notes", "aside", "items"].some(new_) || now.whole !== was.whole || now.studies.some(s => !known.has(s.name) && !known.has(s.card));
}

/** Every path of `l` a delete will reach, looked up once first: throws for a link or a name that isn't one, before anything goes. */
function checkPaths(p, l, dir) {
  for (const s of l.studies) if (s.page && !s.stays) ownPath(dir, "", s.name);
  for (const c of [...l.cards, ...l.notes, ...l.aside]) ownPath(p.data, "card-chats", `${c}.jsonl`);
  for (const i of l.images) ownPath(p.data, "attachments", i);
}

/** The one line kept of the Drop. */
function writeRecord(p, entry, l) {
  if (readDropped(p.data).some(d => d.uid === entry.uid)) return;
  const names = (xs) => (xs.length ? xs : undefined);
  fs.appendFileSync(droppedFile(p.data), JSON.stringify({
    at: entry.at, uid: entry.uid, id: l.id, alone: l.whole ? undefined : true, studies: l.studies.map(s => s.name), cards: l.cards,
    also: [...l.turns, ...l.sides, ...l.notes, ...l.aside].filter(x => x !== l.id), stays: names(l.studies.filter(s => s.stays).map(s => s.name)), by: "designer",
  }) + "\n");
}

/** Cancels the answers being written for `l`: the asker's jobs, by their own process and only when it is still that one. */
function cancelAnswers(p, l, deps) {
  const ids = idsOf(l), dir = path.join(stateFor(p.name), "asker"), kill = deps.kill ?? ((pid) => process.kill(-pid, "SIGKILL"));
  const root = (id) => String(id ?? "").replace(/-(S|R\d+)$/, "");
  withLock(p, () => {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const name of names.filter(n => /^[A-Z][A-Za-z0-9-]*-\d+\.json$/.test(n))) {
      const file = ownPath(dir, "", name), job = file && readJson(file, null);
      if (!job || job.project !== p.project || ![root(job.id), job.thread, job.card, job.side].some(x => ids.has(x))) continue;
      if (Number.isSafeInteger(job.pid) && job.pid > 1 && job.start && String((deps.start ?? proc.start)(job.pid) ?? "") === String(job.start)) {
        try { kill(job.pid); } catch (e) { if (e.code !== "ESRCH") throw e; }
      }
      fs.rmSync(file, { force: true });
      for (const lock of new Set([job.id, job.thread])) if (/^[A-Za-z0-9-]+$/.test(lock ?? "")) fs.rmSync(path.join(dir, `${lock}.lock`), { recursive: true, force: true });
    }
  });
}

/** Takes the words of the cards `gone` out of what the board numbers a Queued line by: before the cards go, as only they say which
 *  words are theirs. The counters stay, so no number is given again. */
function unnumber(p, gone) {
  const ids = record(p.ids), texts = numberedTexts(p, gone);
  if (ids.queued) keep(p.ids, ids, { ...ids, queued: without(ids.queued, t => texts.has(t)) });
}

/** Takes `l`'s queued study cards and open looks and decides off the board, and rings the PM once with the list. */
function offTheBoard(p, entry, l) {
  withAnswerLock(p.queue, () => withQueueLock(p.data, () => {
    const next = list(p.next);
    unnumber(p, new Set(l.cards.filter(c => next.some(t => t.id === c))));
    keep(p.next, next, next.filter(t => !l.cards.includes(t.id)));
    for (const id of l.items) {
      const q = record(p.queue), given = record(p.answers), kind = ["look", "decide"].find(k => (q[k] ?? []).some(x => x.id === id));
      // one answered since is a decision: it stays for the PM to record
      if (kind && !(id in given)) offBoard({ queue: p.queue, answers: p.answers, answerImages: p.answerImages, state: stateFor(p.name), project: p.project }, q, given, kind, id);
    }
    let rung = "";
    try { rung = fs.readFileSync(bellFile(p), "utf8"); } catch { /* none yet */ }
    if (rung.includes(entry.uid)) return;
    // codes alone, and none that spells the idea's own number: this line stays
    const own = idWord(l.id), items = l.items.filter(i => !own.test(i)), unsaid = l.items.length - items.length, and = (xs) => xs.join(", ");
    const said = [
      l.queued.length ? `Out of Queued: ${and(l.queued)}.` : "",
      l.cards.length ? `Its studies, now deleted: ${and(l.cards)}. Start, resume or re-look none of them.` : "",
      l.aside.length ? `Put aside when it was parked, now deleted: ${and(l.aside)}.` : "",
      l.items.length ? `Off their list, unanswered: ${and([...items, ...(unsaid ? [`${unsaid} more of its own`] : [])])}.` : "",
      l.notes.length && l.whole ? `Gone from To do: ${and(l.notes.filter(n => n !== l.id))}.` : "",
    ].filter(Boolean).join(" ");
    bell(p, { kind: "idea", uid: entry.uid, how: "drop", text: `The designer dropped ${l.whole ? "an idea" : "a study"} for good. ${said}`.trim() });
  }));
}

/** `card` without what it says of a dropped record, or, when one study went, put on its idea in that study's place. */
function relinked(card, l, gone) {
  const lost = ["question", "idea", "from", "of"].filter(k => gone.has(card[k]) || l.studies.some(s => card[k] === `study:${s.name}` || card[k] === s.name) || (l.whole && card[k] === l.id));
  if (!lost.length) return card;
  const next = Object.fromEntries(Object.entries(card).filter(([k]) => !lost.includes(k)));
  if (l.whole || next.question || next.idea || next.from) return next;
  return { ...next, ...(l.id.startsWith("Q") ? { question: l.id } : l.id.startsWith("study:") ? { idea: l.id } : { from: l.id }) };
}

/** A question that stays, without the studies and notes that went from what it says it made: a code left there would keep a study on
 *  its idea with nothing of it left. A Make whose card went made nothing now (`dismissed`, or it would read as still being written),
 *  and a question only that Make had archived isn't put away by it any more (a Brainstorm's archive is the designer's own). */
function unmade(q, l, gone, at) {
  const lost = (id) => gone.has(id) || l.studies.some(s => id === `study:${s.name}`), one = ["idea", "task", "study"], many = ["ideas", "tasks", "studies"];
  const next = Object.fromEntries(Object.entries(q).flatMap(([k, v]) => {
    if (one.includes(k) && lost(v)) return [];
    if (!many.includes(k) || !Array.isArray(v) || !v.some(lost)) return [[k, v]];
    const left = v.filter(x => !lost(x));
    return left.length ? [[k, left]] : [];
  }));
  const single = (x) => one.some(k => x[k]);
  if (!single(q) || single(next)) return next;
  if (["makeIdea", "makeTask", "makeStudy"].some(k => q[k])) return { ...next, dismissed: q.dismissed ?? at };
  if (q.brainstorm) return next;
  const { archived: _a, ...open } = next;
  return { ...open, read: q.read ?? at }; // (its answer was acted on, so it isn't back in For you: T1048)
}

/** Mark `m` with nothing left in it of study `name`: its verdict gone, from under any later one too, and its cards from those put
 *  aside. The idea stays as it is now: a Park given on that study still holds, and so do the tasks it took out of Queued. */
function markWithout(m, name, cards) {
  let next = m;
  while (next.verdict?.study === name) { const { verdict, ...rest } = next, under = verdict.before?.verdict; next = { ...rest, ...(under ? { verdict: under } : {}) }; }
  if (next.verdict?.before) next = { ...next, verdict: { ...next.verdict, before: markWithout(next.verdict.before, name, cards) } };
  if (Array.isArray(next.cards)) { const left = next.cards.filter(c => !cards.includes(c?.id)); next = { ...next, cards: left }; if (!left.length) delete next.cards; }
  return next;
}

/**
 * Takes ids and names out of a file others append to while the board runs (the bell, the metrics, the PM's log): written over in
 * place, byte for byte as long, so no line written meanwhile is lost and a reader's place in it still holds. A line `owns`
 * becomes an empty object; any other keeps all but the words, which become dashes: `ids`, and `names`, a study's page whole (t1-kite
 * isn't in t1-kite-v2), never a key or a line's kind, nor in a link to anywhere but the previews. A page named by one plain word is
 * only itself where a page is named.
 */
export function blank(file, { ids = [], names = [] } = {}, owns = () => false) {
  let text;
  try { if (fs.lstatSync(file).isSymbolicLink()) return; text = fs.readFileSync(file, "utf8"); } catch { return; }
  const any = (ws) => `(?:${ws.map(w => w.replace(/[^A-Za-z0-9]/g, "\\$&")).join("|")})`, plain = names.filter(n => /^[A-Za-z]+$/.test(n)), coded = names.filter(n => !plain.includes(n));
  const id = ids.length ? new RegExp(`(?<![A-Za-z0-9])${any(ids)}(?![A-Za-z0-9])`, "g") : null;
  const forms = [
    names.length && `(?<=study%3A)${any(names)}(?![A-Za-z0-9_-])`,
    coded.length && `(?<![A-Za-z0-9_-]|"(?:kind|how|rule)":")${any(coded)}(?![A-Za-z0-9_-]|":)`,
    plain.length && `(?:(?<=study:|/preview/(?:~[\\w-]+/)?|"(?:name|study|page)":")${any(plain)}(?![A-Za-z0-9_-])|(?<=//[^/\\s"]+/(?:~[\\w-]+/)?)${any(plain)}(?=/))`,
  ].filter(Boolean), word = forms.length ? new RegExp(forms.join("|"), "g") : null;
  const bases = previewBases(), dashes = (m) => "-".repeat(m.length);
  // a name in a link to another site is that site's own word; the board's own links say study:<name>
  const elsewhere = (line, at) => { const before = line.slice(0, at), url = /https?:\/\/[^\s"'<>()\\]*$/.exec(before)?.[0]; return !!url && !bases.some(b => url.startsWith(b)) && !/(?:study(?::|%3A)|[?&]name=)$/.test(before); };
  const said = (line) => { const l = id ? line.replace(id, dashes) : line; return word ? l.replace(word, (m, at) => (elsewhere(l, at) ? m : dashes(m))) : l; };
  const fd = fs.openSync(file, "r+");
  try {
    let at = 0;
    for (const line of text.split("\n")) {
      const size = Buffer.byteLength(line);
      let mine = false;
      if (line.startsWith("{")) try { mine = owns(JSON.parse(line)); } catch { /* a line still being written */ }
      const out = mine ? "{}".padEnd(size) : said(line);
      if (out !== line && Buffer.byteLength(out) === size) fs.writeSync(fd, out, at);
      at += size + 1;
    }
  } finally { fs.closeSync(fd); }
}

/** Deletes the designer's and the agent's words in `l`, and every mark of it; `at`, when it was dropped. */
function deleteWords(p, l, at) {
  const gone = idsOf(l), names = l.studies.map(s => s.name), state = stateFor(p.name);
  // what names the idea in a line: its number and its chat's, and its studies' pages; for one study, that page
  // (a study with no page yet goes by its card's code, which the PM's own lines keep)
  const words = { ids: l.whole ? [...new Set([...(l.id.startsWith("study:") ? [] : [l.id]), ...l.turns, ...l.sides])] : [], names: names.filter(n => !l.studies.some(s => s.card === n)) };
  withLock(p, () => withQueueLock(p.data, () => {
    const drop = (file, mine) => { const was = record(file); keep(file, was, without(was, mine)); };
    unnumber(p, gone);
    const questions = list(p.questions);
    keep(p.questions, questions, questions.filter(q => !gone.has(q.id)).map(q => unmade(q, l, gone, at)));
    drop(p.questionAnswers, k => gone.has(k) || gone.has(k.replace(/-(S|R\d+)$/, "")));
    for (const f of [sessionsFile(p), summariesFile(p), savesFile(p)]) drop(f, k => gone.has(k));
    const marks = marksOf(p);
    keep(ideasFile(p), marks, Object.fromEntries(Object.entries(marks)
      .filter(([k]) => !(l.whole && k === l.id) && !names.some(n => k === `study:${n}`))
      .map(([k, m]) => [k, names.reduce((x, n) => markWithout(x, n, l.cards), m)]).filter(([, m]) => Object.keys(m).length)));
    forgetJoins(p, l.whole ? l.id : "", names.map(n => `study:${n}`));
    for (const f of [p.todo, p.next, p.taken, p.data + "/unqueued.json"]) { const was = list(f); keep(f, was, was.filter(t => !gone.has(t?.id)).map(t => relinked(t, l, gone))); }
    // the asker's: its asks are read by their place in the file, its tasks taken whole under this lock
    blank(asksFile(p), {}, a => gone.has(a.id));
    let tasks = "";
    try { tasks = fs.readFileSync(tasksFile(p), "utf8"); } catch { /* none waiting */ }
    const left = tasks.split("\n").filter(t => { try { const x = JSON.parse(t); return !gone.has(x.thread) && !gone.has(x.card); } catch { return !!t; } });
    if (tasks && left.length < tasks.split("\n").filter(Boolean).length) fs.writeFileSync(tasksFile(p), left.map(t => t + "\n").join(""));
    for (const id of gone) {
      const chat = ownPath(p.data, "card-chats", `${id}.jsonl`);
      if (chat) fs.rmSync(chat);
      fs.rmSync(streamFile(p, id), { force: true });
      fs.rmSync(sentFile(p, id), { force: true });
    }
    const reads = readJson(readsFile(p), null);
    if (reads && typeof reads === "object" && [...gone].some(id => id in reads)) keep(readsFile(p), reads, without(reads, k => gone.has(k)));
    const viewed = readJson(state + "/viewed.json", null);
    if (viewed && typeof viewed === "object" && l.items.some(i => i in viewed)) writeState(state, "viewed.json", without(viewed, k => l.items.includes(k)));
    // (a study sent back is told by its page: that line has its title and the designer's words)
    blank(bellFile(p), words, b => gone.has(b.id) || l.items.includes(b.id) || (b.kind === "study" && names.includes(b.name)));
    blank(eventsFile(p.data), words);
    blank(pmLogFile(p.data), words);
    // last, once nothing left names one
    for (const name of unnamedImages(p, l.images)) { const file = ownPath(p.data, "attachments", name); if (file) fs.rmSync(file); }
  }));
}

/** Deletes the pages of `l`'s studies; one that `stays` is only out of the lists. */
function deletePages(p, l, dir) {
  for (const s of l.studies) {
    if (s.page && !s.stays) {
      const page = ownPath(dir, "", s.name);
      if (page) fs.rmSync(page, { recursive: true });
      let names = [];
      try { names = fs.readdirSync(dir); } catch { /* none */ }
      for (const n of names) if (["new", "old"].some(k => n.startsWith(`.${s.name}.${k}-`) && /^\d+$/.test(n.slice(s.name.length + 6)))) { const left = ownPath(dir, "", n); if (left) fs.rmSync(left, { recursive: true }); }
    }
    if (!s.stays) forgetStudy(p.data, s.name, dir);
  }
}

/**
 * Goes on with Drop `entry` as far as it can: "waiting" (a study is stopping), "failed" (nothing was deleted; the entry says why)
 * or "done". An error in a later step is thrown, and that step is run again next time. `deps`: { reply, memberState, kill, start,
 * ideas, dir, now, after } for the tests; `after(step)` runs once each step is finished and kept.
 */
export function runDrop(p, entry, deps = {}) {
  const now = deps.now ?? Date.now(), dir = deps.dir ?? previewsDir();
  const ideas = deps.ideas ?? (() => readState(p.project, { readOnly: true }).ideas ?? []);
  let e = entry;
  const next = (step, more = {}) => { const { error: _e, ...rest } = e; e = { ...rest, ...more, step: STEPS[STEPS.indexOf(step) + 1] }; save(p, e.uid, e); };
  const done = (step) => { next(step); deps.after?.(step); };
  const fail = (why, told) => { const { error: _e, ...rest } = e; save(p, e.uid, { ...rest, ...(told ? { told } : {}), failed: { at: new Date(now).toISOString(), why } }); return "failed"; };
  if (e.failed) return "failed";
  if (e.step === "stop") {
    const again = () => { const all = ideas(), idea = all.find(i => i.id === e.id); return idea ? dropList(p, idea, { study: e.study ?? e.list.study ?? "", dir, ideas: all }) : { error: `${e.id} isn't on the board any more` }; };
    let l, s;
    try {
      l = again();
      if (l.error) return fail(l.error);
      // (what refuses it below refuses it here too, before anything is stopped)
      if (l.tasks.length) return fail(dropTasks(l));
      if (added(e.list, l)) return fail(DROP_CHANGED);
      s = stopMaking(p, e, l, deps, now);
      if (s.failed) return fail(s.failed, s.told);
      if (s.wait) { save(p, e.uid, { ...e, told: s.told }); return "waiting"; }
      // looked at again under the lock every press takes, so nothing joins it between the look and the record
      const no = withQueueLock(p.data, () => {
        l = again();
        if (l.error) return l.error;
        if (l.tasks.length) return dropTasks(l);
        if (added(e.list, l)) return DROP_CHANGED;
        checkPaths(p, l, dir);
        next("stop", { list: l, told: s.told });
        return "";
      });
      if (no) return fail(no, s.told);
    } catch (err) { return fail(`What it reaches couldn't be checked: ${err.message}`); }
    deps.after?.("stop");
  }
  const l = e.list;
  if (e.step === "record") { writeRecord(p, e, l); done("record"); }
  if (e.step === "answers") { cancelAnswers(p, l, deps); done("answers"); }
  if (e.step === "board") { offTheBoard(p, e, l); done("board"); }
  if (e.step === "words") { deleteWords(p, l, e.at); done("words"); }
  if (e.step === "folder") {
    for (const id of l.folders ?? []) { eraseIdea(p, id); forgetWork(p, id); }
    if (l.folder) { eraseIdea(p, l.folder.idea, l.folder.piece); forgetWork(p, l.folder.idea, l.folder.piece ? l.study ?? l.id.slice("study:".length) : ""); }
    done("folder");
  }
  if (e.step === "pages") { deletePages(p, l, dir); deps.after?.("pages"); }
  save(p, e.uid, null);
  return "done";
}

/** Goes on with every Drop of the project's not finished: { waiting: whether one still is }. An error is kept on the entry, said in the
 *  board's log, and tried again a while later. */
export function sweepDrops(p, deps = {}) {
  const now = deps.now ?? Date.now();
  let waiting = false;
  for (const e of dropsOf(p)) {
    if (e.failed) continue;
    if (e.error && now - Date.parse(e.error.at) < AGAIN_MS) { waiting = true; continue; }
    try { if (runDrop(p, e, deps) === "waiting") waiting = true; } catch (err) {
      waiting = true;
      console.error(`board: Drop ${e.uid} stopped partway, tried again soon:`, err);
      const at = dropsOf(p).find(d => d.uid === e.uid);
      if (at) try { save(p, e.uid, { ...at, error: { at: new Date(now).toISOString() } }); } catch { /* the lock is held: next time */ }
    }
  }
  return { waiting };
}
