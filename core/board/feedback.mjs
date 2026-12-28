// The board's side of the feedback intake (T819): what the designer's Feedback view reads, and what they do with a report.
// Only Ringmaster's own project (feedback.mjs sourceRepo) has it; every other project's board answers 404.
//
//   listFeedback   GET /api/feedback: each report's checked fields, from an allow-list. Never a word the reporter typed,
//                  and why it is held only for the page's key: an agent that knew would word its next one around the rule
//   quoteOf        GET /api/feedback-quote: one report's own words, marked as a quote. The server gives it only to a page
//                  holding its live key (T566), so to the designer's view and not to a member's or the PM's request.
//   syncHeld       each held report as a `run` item (auto "feedback") on the designer's list, in fixed words
//   cardPress      "Make it a card" on a report's decide: the board queues the card itself (T821, feedback.mjs queueCard)
//   act            Make it a task, Dismiss and the rest of ACTIONS: the designer's alone
//   whoOf, sayOf   what a report's page says first, in words for someone who knows none of ours: one place for the web board,
//                  the iPhone app and the item
//
// The words are another agent's. An error here is in fixed words too: a parse error quotes the text it broke on.
import fs from "node:fs";
import path from "node:path";
import { FEEDBACK } from "../paths.mjs";
import { readJson, withQueueLock, writeJson } from "../queue-lib.mjs";
import { withAnswerLock } from "../answer-lock.mjs";
import { FIELDS, openIdea, queueCard, sourceRepo } from "../feedback.mjs";
import { COPY_RUN, MAX_PROSE, UNSORTED, badProse, changeReport, copies, startSort } from "../feedback-sort.mjs";
import { projects } from "./state.mjs";

const ID = /^R-\d+$/;
/** A report still unsorted after this long has lost its sorter (a restart, a crash): it shows as held. */
const SORT_MS = 10 * 60_000;
/** The actions by name, as an item's buttons and the view say them. `task` queues the card in that one press (T1083).
 *  `words` and `card` are its two halves, which the page no longer shows: an iPhone app from before still presses them. */
export const ACTIONS = { task: "Make it a task", release: "Try the summary again", drop: "Dismiss", words: "In my words", card: "Queue as a card", discovery: "Save as an idea", "not-a-bug": "Not a bug" };
/** Each rule that holds a report: its name under Details, and the end of "Your workers can't see it yet, because …". */
const RULES = {
  secret: ["what looks like a password or key", "it may have a password or key in it"],
  url: ["a web address", "it has a web address in it, which could lead them somewhere unsafe"],
  "pipe-to-shell": ["a download piped into a shell", "it has a command that downloads and runs something"],
  "secret-path": ["a path where keys are kept", "it names a place where passwords are kept"],
  encoded: ["encoded text", "it has a long run of scrambled text in it"],
  "repro-writes": ["steps that change something", "the steps it gives would change something if they were followed"],
  sorter: ["a summary that failed its checks", "its short summary couldn't be written"],
  unsorted: ["no summary yet: sorting didn't finish", "its short summary was never finished"],
};

const real = (f) => { try { return fs.realpathSync(f); } catch { return path.resolve(f); } };
/** Whether `root` is Ringmaster's own project, the one whose designer reads the intake. */
export const hasFeedback = (root) => !!sourceRepo() && real(sourceRepo()) === real(root);

/** A report's project as agents and the board may show it: a registered project's name, in a name's shape. Its own config
 *  says what it is called, so anything else is that project's unchecked words. */
const projectOf = (r, known = projects()) => /^[\w.-]{1,40}$/.test(r.project) && known.some(p => p.name === r.project) ? r.project : "another project";
/** Who wants what kind of thing: a report's first line, and its item's title. */
function whoOf(r, known) {
  const from = projectOf(r, known);
  return `${from[0].toUpperCase()}${from.slice(1)}'s PM ${r.kind === "request" ? "asked for a change to" : "reported a problem with"} Ringmaster`;
}
/** Where a report stands and what that means for the designer, in a sentence or two, or "" for one with nothing to add. Why
 *  one is held is in it, so it goes only to the page's key. */
function sayOf(r, { decide, busy }) {
  if (decide) return "A question about it is waiting in For you. Answer that first.";
  if (busy) return "Its short summary is being written. You can wait for it, or say what should change now.";
  if (r.status === "held") {
    const why = [...new Set((r.held ?? []).map(h => RULES[h.rule]?.[1]).filter(Boolean))];
    return `Your workers can't see it yet${why.length ? `, because ${why.length > 1 ? `${why.slice(0, -1).join(", ")} and ${why.at(-1)}` : why[0]}` : ""}.${(r.held ?? []).some(h => h.rule === "secret") ? " It stays with you." : ""}`;
  }
  if (r.status === "carded") return `It's a task now: ${r.card}.`;
  if (r.status === "discovery") return `You saved it as an idea${r.idea ? `: ${r.idea}, in Ideas` : ""}.`;
  if (r.status === "dropped") return "You dismissed it. Nothing more happens with it.";
  if (r.status === "not-a-bug") return "You marked it not a bug. Nothing more happens with it.";
  return "";
}
/** The queue, or null when it, or its list of decides, can't be read: nothing says then what already waits on a report. */
function queueOf(p) {
  const q = readJson(p.queue, null);
  return q && typeof q === "object" && (q.decide === undefined || Array.isArray(q.decide)) ? q : null;
}

/** One report and the time its file was written, or null: a real file in the intake's own folder that names itself, never
 *  a link to something else (`file` in feedback.mjs keeps the same rule for the folder). */
function readReport(id, dir) {
  if (!ID.test(id)) return null;
  try {
    const f = path.join(dir, `${id}.json`), d = fs.lstatSync(dir), s = fs.lstatSync(f);
    if (!d.isDirectory() || d.uid !== process.getuid() || !s.isFile() || s.uid !== d.uid) return null;
    const r = readJson(f, null);
    return r?.id === id ? { r, at: s.mtimeMs } : null;
  } catch { return null; }
}
/** Every report, newest first; one that can't be read is left out. */
function reports(dir = FEEDBACK) {
  let files = []; try { files = fs.readdirSync(dir); } catch {}
  return files.filter(f => /^R-\d+\.json$/.test(f)).flatMap(f => readReport(f.slice(0, -5), dir) ?? []).sort((a, b) => Number(b.r.id.slice(2)) - Number(a.r.id.slice(2)));
}

const sorting = (r, at, now) => r.status === "held" && (r.held ?? []).length > 0 && r.held.every(h => h.rule === "unsorted") && now - at < SORT_MS;
/** The decide on the queue that asks about a report, if one is: one this board posted, by the report's own list of them,
 *  and still about it. */
const decideFor = (q, r) => (q?.decide ?? []).find(d => d?.id && d.feedback === r.id && r.decides?.includes(d.id))?.id;
/** Every item on the queue with this ID, of any kind. */
const withId = (q, id) => ["decide", "look", "run"].flatMap(k => (Array.isArray(q?.[k]) ? q[k] : []).filter(x => x?.id === id));

/** The actions a report takes now. None while its decide waits: that answer comes first. */
function allowed(r, { decide, busy } = {}) {
  if (decide) return [];
  if (r.status === "held") return busy ? ["task", "drop", "words", "not-a-bug"] : ["task", "release", "drop", "words", "not-a-bug"];
  if (r.status === "new") return r.sorted ? ["task", "card", "discovery", "words", "drop", "not-a-bug"] : ["task", "drop", "words", "not-a-bug"];
  return [];
}

/** One report as the view gets it: named fields only, so a field added to the file later isn't sent by accident. */
function viewOf({ r, at }, q, now, known, designer) {
  const refs = Array.isArray(r.refs) ? r.refs : [], decide = decideFor(q, r), busy = sorting(r, at, now);
  return {
    id: r.id, kind: r.kind, at: r.at, project: projectOf(r, known), release: r.release ?? null, commit: r.commit ?? null,
    status: busy ? "sorting" : r.status, who: whoOf(r, known), ...(designer ? { says: sayOf(r, { decide, busy }) } : {}),
    ...(designer ? { held: r.status === "held" && !busy ? r.held.map(h => ({ rule: h.rule, field: h.field, words: RULES[h.rule]?.[0] ?? "a rule" })) : [] } : {}),
    ...(r.sorted && r.status !== "held" ? { sorted: Object.fromEntries(["kind", "area", "symptom", "command", "clusterKey", "summary", "ask", "causeGuess", "by"].filter(k => r.sorted[k]).map(k => [k, r.sorted[k]])) } : {}),
    ...(designer && r.sort?.failed ? { failed: r.sort.failed } : {}),
    // only what was looked up and found; a name that wasn't is the reporter's word, so it is counted, not shown
    // one still held, or dropped or put in the designer's words while it was (its rules are kept), gives them only to the
    // page's key, as why it is held: its own references never passed
    evidence: !designer && (r.status === "held" || r.held?.length || r.reworded?.rules) ? [] : refs.filter(x => x.exists === true).map(x => ({ kind: x.kind, value: x.value, ...(x.where ? { where: x.where } : {}) })),
    unchecked: refs.filter(x => x.exists !== true).length,
    ...(decide ? { decide } : {}),
    ...(r.card ? { card: r.card } : {}), ...(r.idea ? { idea: r.idea } : {}),
    actions: q ? allowed(r, { decide, busy }) : [],
  };
}

/** GET /api/feedback. `designer`: the request had the page's key. */
export function listFeedback(p, { designer = false, dir = FEEDBACK, now = Date.now() } = {}) {
  const q = queueOf(p), known = projects();
  return { ok: true, reports: reports(dir).map(x => viewOf(x, q, now, known, designer)) };
}

/** The board state's `feedback`: how many are held and how many wait for the designer to sort out. */
export function countFeedback(dir = FEEDBACK, now = Date.now()) {
  const all = reports(dir);
  return { held: all.filter(({ r, at }) => r.status === "held" && !sorting(r, at, now)).length, new: all.filter(({ r }) => r.status === "new").length };
}

/** GET /api/feedback-quote: the reporter's words, each under its field, or null when there is no such report. */
export function quoteOf(id, dir = FEEDBACK) {
  const r = readReport(id, dir)?.r;
  return r ? { ok: true, id, quote: true, from: projectOf(r), words: Object.fromEntries(FIELDS.filter(k => r[k]).map(k => [k, String(r[k])])) } : null;
}

/** When a report was sent, to the minute: what tells two held ones from one project apart, on the item as in the list. */
const sentAt = (r) => { const at = new Date(r.at); return Number.isNaN(+at) ? "" : `Sent ${at.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. `; };
/** A held report as the designer's item. Its ID isn't the report's, which a run item of the PM's could have, and a report
 *  held again after a Release gets a new one, so it notifies again. */
function itemOf(r, known) {
  const n = r.released?.times ?? 0;
  return {
    id: `${r.id}held${n ? n + 1 : ""}`, auto: "feedback", feedback: r.id, title: whoOf(r, known),
    // agents read the queue: that it waits, never why
    what: `${sentAt(r)}Your workers can't see it until you've looked. Write what should change, leaving out links, file names, commands and card numbers, and press ${ACTIONS.task}. Or press ${ACTIONS.drop}. Its own words are on its page in In-market.`,
    tone: "warning", commands: [], options: [ACTIONS.task, ACTIONS.drop],
  };
}
const bare = ({ asked: _a, ...x }) => JSON.stringify(x);

/** Makes the designer's held items match the held reports: one put on for each, and off once it is settled. One the PM
 *  cleared by hand comes back while its report is held. Writes only on a difference. */
export function syncHeld(p, { dir = FEEDBACK, now = Date.now() } = {}) {
  const known = projects();
  const want = () => reports(dir).filter(({ r, at }) => r.status === "held" && !sorting(r, at, now)).map(({ r }) => itemOf(r, known)).reverse();
  const mine = (q) => (Array.isArray(q?.run) ? q.run : []).filter(x => x?.auto === "feedback");
  const same = (q, w) => JSON.stringify(mine(q).map(bare).sort()) === JSON.stringify(w.map(bare).sort());
  const q0 = readJson(p.queue, null);
  if (!q0 || same(q0, want())) return;
  withAnswerLock(p.queue, () => {
    const q = readJson(p.queue, null), w = want();
    if (!q || same(q, w)) return;
    const had = new Map(mine(q).map(x => [x.id, x]));
    q.run = [...(Array.isArray(q.run) ? q.run : []).filter(x => x?.auto !== "feedback"), ...w.map(x => ({ ...x, asked: had.get(x.id)?.asked ?? new Date(now).toISOString() }))];
    writeJson(p.queue, q);
  });
}

/** Is this item a held report's, here? Its ID says so too, so a button pressed on one that has just been settled in another
 *  window is never taken as an answer for the PM. */
export const isHeld = (root, q, id) => (Array.isArray(q?.run) ? q.run : []).some(x => x?.auto === "feedback" && x.id === id) || (hasFeedback(root) && /^R-\d+held\d*$/.test(String(id)));

/** The report that held item `id` on the queue is really for, or null: the one item with that ID, and the very one the report
 *  makes. A run item is anyone's to write (`ringmaster ask` keeps fields it doesn't know), so its own word isn't taken. */
export function reportOf(q, id, dir = FEEDBACK) {
  const [item, twin] = withId(q, id), known = projects();
  if (!item || twin) return null;
  return reports(dir).find(({ r }) => r.status === "held" && bare(itemOf(r, known)) === bare(item))?.r.id ?? null;
}

const TYPED = [ACTIONS.task, ACTIONS.words];
/** The action an item's answer is: a button's words alone, or "Make it a task: " (or "In my words: ") and what the designer
 *  typed. A note after any other button's words isn't a press: "Dismiss: not yet" says the opposite. */
export function actionIn(text) {
  const t = String(text ?? "").trim();
  const [act, name] = Object.entries(ACTIONS).find(([, n]) => t === n || (TYPED.includes(n) && t.startsWith(n + ": "))) ?? [];
  return act ? { act, text: t.slice(name.length + 2).trim() } : null;
}

/** Why this caller can't act on any report here, or "". Asked before a report is looked for, so the answer says nothing of it. */
export const refused = (root, designer) => !hasFeedback(root) ? "This board has no feedback" : designer ? "" : "Only the designer can act on a report, on the board";

/** Does one action (`a`: { id, act, text?, shown? }, and nothing else in it is read) on a report. Returns "" or why not.
 *  Save as an idea makes the idea: `open` says whether an earlier one still is, and `began` gets a new one, to be answered as
 *  any brainstorm is. Make it a task queues the card: `queued` gets it, in the hold of the queue's lock that queued it. */
export function act(root, p, a, { designer = false, dir = FEEDBACK, sort = startSort, open, began = () => {}, queued = () => {} } = {}) {
  const no = refused(root, designer);
  if (no) return no;
  const id = String(a?.id ?? ""), how = String(a?.act ?? "");
  if (!ID.test(id)) return "No such report";
  if (!readReport(id, dir)) return "No such report";
  if (!Object.hasOwn(ACTIONS, how)) return `Choose one: ${Object.values(ACTIONS).join(", ")}`;
  let idea = null, error = "";
  try {
    // Save as an idea writes the chats, as ringmaster idea join does (T1031), and Make it a task the queued cards: under the
    // queue's lock too, taken before the report's
    const queue = (run) => (["discovery", "task"].includes(how) ? withQueueLock(path.dirname(p.next), run) : run());
    error = withAnswerLock(p.queue, () => queue(() => how === "task" ? makeTask(p, id, a, dir, queued) : settle(p, id, how, a.text, dir, r => {
      const { q, made } = openIdea(p, r, projectOf(r), { open });
      if (made) idea = q;
      return q.id;
    })));
    // it stays held, unsorted, until its summary passes the checks
    if (!error && how === "release") sort(id, { dir });
  } catch (e) { error = e?.code === "ENOENT" ? "No such report" : "This report couldn't be changed: try again"; }
  // made even if the report couldn't be written after it: pressed again, the report finds it
  if (idea) began(idea);
  if (error) return error;
  try { syncHeld(p, { dir }); } catch {} // done; the next state read lists it
  return "";
}

const ASKED = "A question about this report waits in For you: answer that first";
/** What to change in the designer's sentence, for each thing badProse finds: ordinary words trip some of them (and/or). */
export const CHANGE = {
  "odd characters": "Use plain letters: take out any emoji, symbol or letter that isn't from the English alphabet",
  "web address": "Take out the web address, and say what is there instead",
  address: "Take out the @: it reads as somebody's address",
  command: "Part of this reads as a command. Say in plain words what it does, without symbols such as < > = or |",
  path: "Part of this reads as a file name: a slash, or a dot inside a word. Leave file names out, and write \"and\" or \"or\" for \"and/or\"",
  "card or commit": "Part of this reads as a card's number or a code, such as T12. Say in plain words what it is instead",
  "held text": "Part of this reads as a password, a key or a script. Leave it out",
};

/** Make it a task (T1083): one press queues the card, with no decide after it. Its text is the designer's own sentence
 *  (`a.text`), or the checked summary their page showed (`a.shown`), which must still be the report's: what they read is what
 *  they agreed to, as with a decide (cardPress). Never a word of the report. One card a report. */
function makeTask(p, id, a, dir, queued) {
  const typed = String(a.text ?? "").trim(), had = readReport(id, dir)?.r;
  if (had?.card) return `This report is a task already: ${had.card}`;
  if (had && !["held", "new"].includes(had.status)) return "This report was put away already: look at it again";
  if (typed || !had?.sorted || had.status !== "new") {
    // their words are on the report before the card is made: a write that fails after it loses neither, and the next press
    // finds the same card (queueCard)
    const no = settle(p, id, "words", typed, dir);
    if (no) return no;
  }
  let refused = "", card = null;
  changeReport(id, r => {
    refused = ""; card = null;
    const no = (why) => { refused = why; return null; }, q = queueOf(p), decide = decideFor(q, r);
    if (!q) return no("The board's queue can't be read");
    if (decide) return no(ASKED);
    if (r.card || r.status !== "new" || !r.sorted) return no("This report has changed: look at it again");
    if (!typed && a.shown !== r.sorted.summary) return no("Its summary has changed since you read it. Read it again, then press");
    card = queueCard(p, r, projectOf(r));
    return { ...r, status: "carded", card: card.id, settled: { at: new Date().toISOString() } };
  }, dir);
  if (card) queued(card);
  return refused;
}

function settle(p, id, how, typed, dir, discover) {
  const at = new Date().toISOString(), q = queueOf(p);
  if (!q) return "The board's queue can't be read";
  let mtime = 0; try { mtime = fs.statSync(path.join(dir, `${id}.json`)).mtimeMs; } catch {}
  let refused = "", ask = null;
  changeReport(id, r => {
    refused = ""; ask = null;
    const no = (why) => { refused = why; return null; };
    const decide = decideFor(q, r);
    if (decide) return no(ASKED);
    if (!allowed(r, { busy: sorting(r, mtime, Date.now()) }).includes(how)) return no(`${ACTIONS[how]} doesn't fit this report now: look at it again`);
    const was = r.status === "held" ? { rules: r.held.map(h => h.rule) } : {};
    if (how === "release") return { ...r, held: [UNSORTED], released: { at, ...was, times: (r.released?.times ?? 0) + 1 } };
    if (how === "drop") return { ...r, status: "dropped", settled: { at } };
    if (how === "not-a-bug") return { ...r, status: "not-a-bug", settled: { at } };
    if (how === "discovery") return { ...r, status: "discovery", idea: discover(r), settled: { at } };
    if (how === "words") {
      const summary = String(typed ?? "").replace(/\s+/g, " ").trim();
      if (!summary) return no("Say what should change, in your own words");
      if (summary.length > MAX_PROSE) return no(`Your words can be ${MAX_PROSE} characters at most (these are ${summary.length})`);
      // these go to agents: the reporter's own wording mustn't come along in a paste
      if (copies(summary, r)) return no(`That repeats ${COPY_RUN} or more of the report's words in a row: say it your own way`);
      const bad = badProse(summary);
      if (bad) return no(CHANGE[bad] ?? "Your workers read this, and part of it can't go to them: say it in plain words");
      const s = r.sorted ?? {};
      // no cluster key: grouped with other reports, an idea would show the first one's summary and not these words
      return { ...r, status: "new", held: [], reworded: { ...r.reworded, at, ...was }, sort: undefined,
        sorted: { kind: s.kind ?? r.kind, area: s.area ?? "other", symptom: s.symptom ?? "", command: s.command ?? "none", clusterKey: "", summary, ask: "", causeGuess: "", by: "designer" } };
    }
    // the ID is kept on the report first: one lost before the queue is written is skipped, never used twice
    // nor one that is on the queue, or has an answer waiting, for something else
    const asks = Array.isArray(r.decides) ? r.decides : [], answers = fs.existsSync(p.answers) ? readJson(p.answers, null) : {}, idFor = (k) => `D-${id.replace("-", "")}card${k > 1 ? k : ""}`;
    if (!answers || typeof answers !== "object") return no("The board's answers can't be read, so nothing was changed");
    let n = asks.length + 1;
    while (asks.includes(idFor(n)) || withId(q, idFor(n)).length || Object.hasOwn(answers, idFor(n))) n++;
    ask = decideOf(r, idFor(n), at);
    return { ...r, decides: [...asks, ask.id] };
  }, dir);
  if (ask) writeJson(p.queue, { ...q, decide: [...(q.decide ?? []), ask] });
  return refused;
}

const CARD = "Make it a card";
/** The answer `text` to item `id`, when that item is a report's decide: { error } when it can't be given or isn't the
 *  designer's, { make } to make the card, before the answer is saved (it returns the card, queueCard's, or null when the
 *  report has one already), or null for every other answer. Call it under the queue's lock. The decide is a report's only
 *  by that report's own list (one that only says so is refused), and must still be the very one the board posted: anyone
 *  can write the queue, and what the designer read is what they agreed to. */
export function cardPress(root, p, q, id, text, { designer = false, dir = FEEDBACK } = {}) {
  if (!hasFeedback(root)) return null;
  const items = withId(q, id), [d, twin] = items, r = reports(dir).find(x => x.r.decides?.includes(id))?.r;
  // one that says it is a report's and isn't on that report's list is never an ordinary decide: the report may only be
  // unreadable just now, and its answer would be saved with no card made
  const other = items.map(x => x.feedback).find(f => ID.test(f) && f !== r?.id);
  if (other) return { error: readReport(other, dir) ? `${other} didn't ask ${id}: the PM has to clear it` : `${other} can't be read: try again` };
  if (!r || (!twin && d?.feedback !== r.id)) return null;
  // Leave it too: any answer takes the question off the designer's list
  if (!designer) return { error: `Only the designer can answer ${id}, on the board` };
  const yes = text === CARD || text.startsWith(`${CARD}: `);
  if (r.status === "carded" && !yes) return { error: `${r.id} is ${r.card} already: change that card instead` };
  if (!yes) return null;
  if (twin) return { error: `Two items are called ${id}: the PM has to clear one first` };
  if (!["new", "carded"].includes(r.status) || !r.sorted) return { error: `${r.id} can't be a card as it stands` };
  if (!(q.decide ?? []).includes(d) || bare(d) !== bare(decideOf(r, id))) return { error: `${id} no longer says what the board asked: the PM has to clear it, then press ${ACTIONS.task} on its page` };
  return { make: () => {
    if (r.card) return null; // one card a report, wherever that card has gone since
    const card = queueCard(p, r, projectOf(r));
    changeReport(r.id, x => ({ ...x, status: "carded", card: card.id, settled: x.settled ?? { at: new Date().toISOString() } }), dir);
    return card;
  } };
}

/** The decide Queue as a card posts, from the checked summary alone; its answer goes to cardPress. */
function decideOf(r, id, at) {
  const { summary, ask } = r.sorted;
  return {
    id, title: `Make ${r.id} a card?`, feature: "In-market", feedback: r.id,
    q: `${r.id}, a ${r.kind === "request" ? "request" : "bug report"} from ${projectOf(r)}${r.release ? ` on ${r.release}` : ""}: ${summary}${ask ? ` It asks for: ${ask}` : ""} Make it a card?`,
    options: [CARD, "Leave it"], rec: CARD, newBecause: `${r.id} is a new report`, asked: at,
  };
}
