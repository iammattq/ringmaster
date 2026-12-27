// Notifications (T59, D341): each item that newly appears in a project's Your work (a decide, look or run, a watchdog
// alarm or the PM's context warning, an answer to the designer's question) is announced once, on the laptop's desktop
// (notify-send, core/board/desktop.mjs) and on the phone (Web Push, core/board/push.mjs). The board server polls each
// project it serves, whether or not a page is open; an id once announced is never announced again: an update, a
// re-render or a board restart doesn't repeat it. The ids announced are kept in the project's state folder
// (notified.json); the first look at a project (no file yet) announces nothing and only remembers what is there.
//
// Repeat alerts (T187): a warning is announced again every hour (REPEAT_MS) until it clears: a member's blocker, its
// question once it's the designer's (asks.mjs), a member parked on another project (core/board/waiting.mjs), and a
// watchdog alarm. A Decide, Look or Run item (or a look + decide pair) is a decision, not a warning: it alerts once when
// it arrives and never repeats (T222, D-T222how). A member's block is announced at once (nothing else announces it), an
// alarm an hour after it first showed (its first announcement is the one above). Each can be
// silenced (1 hour, 4 hours, until 08:00 tomorrow) from its alert or its card: a silence stops the alerts only, the
// item stays. When each was first seen and last announced, and the silences, are kept beside notified.json
// (repeat.json), so a board restart neither repeats one early nor forgets a silence. The first look (no file) announces
// none of them and starts each one's hour.
import { gateFor } from "../looks.mjs";
import { contextRuns } from "../context-warning.mjs";
import { stateFor } from "../paths.mjs";
import { answerNew, answerWaits, workNews } from "./unread.mjs";
import { cardAnswers } from "../card-chat.mjs";
import { chatOf, runsOf } from "../discovery.mjs";
import { notDismissed, readJson, writeState } from "../queue-lib.mjs";
import { latestLine } from "./asks.mjs";
import { waitsOf } from "./waiting.mjs";
import fs from "node:fs";
import path from "node:path";

/** The most ids remembered per project: today's items always, then the latest gone ones. */
export const KEEP = 1000;

const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

/**
 * A project's Your work, as the board shows it (core/board/state.mjs, board/src/model.tsx, ly1/Board.tsx): the decides,
 * looks (those that pass the look gate) and runs not yet answered, the alarms not dismissed (the watchdog's and the PM's
 * context warning), and the answers to the designer's questions not yet done (T49, once it is there).
 * @returns {{ key: string, kind: string, id: string, title: string }[]}
 */
export function workItems(p) {
  const queue = obj(readJson(p.queue, {}));
  const answers = obj(readJson(p.answers, {}));
  const bad = gateFor(p, { ...queue, look: arr(queue.look) });
  const out = [];
  const add = (kind, id, title, pair) => { if (typeof id === "string" && id) out.push({ key: `${kind}:${id}`, kind, id, title: String(title ?? ""), ...(pair ? { for: pair } : {}) }); };
  for (const d of arr(queue.decide)) if (!(d?.id in answers)) add("Decide", d?.id, d?.title ?? d?.q);
  for (const l of arr(queue.look)) if (!(l?.id in answers) && !(l?.id in bad)) add("Look", l?.id, l?.title ?? l?.what, typeof l?.for === "string" ? l.for : "");
  for (const r of arr(queue.run)) if (!(r?.id in answers)) add("Run", r?.id, r?.title ?? r?.what);
  const runs = notDismissed([...arr(readJson(p.watch, null)?.runs), ...contextRuns(stateFor(p.name))], readJson(p.dismissed, []));
  for (const r of runs) add(r?.auto === "pm-guard" ? "Warning" : "Alarm", r?.id, r?.title ?? r?.what);
  // the answers to the designer's questions (T49), as many as For you holds: until they act on one (T1048). A Brainstorm's
  // is never there, so it is here only while it's new
  if (p.questions) {
    const qa = obj(readJson(p.questionAnswers, {}));
    // a response's answer (T105) is open while its thread's first question is; a Make an idea (or Make a task, T251) turn's reply is a card, not an answer; a Summarize turn's (T508) is a concept draft in the thread
    const qs = arr(readJson(p.questions, [])), byId = new Map(qs.map(q => [q?.id, q])), said = qs.filter(q => q && !q.makeIdea && !q.makeTask && !q.makeStudy && !q.makeConcept);
    // (For you holds a thread by its last message: an answer they have replied to isn't waiting)
    const last = new Map(said.map(q => [q.followUp ?? q.id, q]));
    for (const q of said) {
      const first = q.followUp ? byId.get(q.followUp) : q;
      if (first && (first.brainstorm ? answerNew(first, qa[q.id]) : last.get(first.id) === q && answerWaits(first, qa[q.id])) && !q.dismissed && typeof qa[q.id]?.text === "string") add("Answer", q.id, q.text);
    }
    // a page a discovery worker left in a chat, or its stop by itself (T1031): the same rule as the page's unread list
    const runs = runsOf(p);
    for (const q of qs) {
      const w = q && !q.followUp && workNews({ ...q, work: runs.filter(r => chatOf(r) === q.id) });
      if (w) out.push({ key: `Answer:${q.id}@${w.id}`, kind: "Answer", id: q.id, title: w.state === "done" ? `${w.title} is ready` : `${w.title} stopped` });
    }
    // and an answer in a card's chat, each announced once
    for (const c of cardAnswers(p)) out.push({ key: `Answer:${c.id}@${c.at}`, kind: "Answer", id: c.id, title: c.text.split("\n")[0].slice(0, 200) });
  }
  return out;
}

/**
 * The items not announced before, and what to remember now. `seen` null (the first look at a project) announces none.
 * @param {{ key: string }[]} items @param {string[] | null} seen
 */
export function fresh(items, seen) {
  const before = new Set(seen ?? items.map(i => i.key));
  const news = items.filter(i => !before.has(i.key));
  const now = items.map(i => i.key);
  const keep = [...now, ...(seen ?? []).filter(k => !now.includes(k))].slice(0, Math.max(KEEP, now.length));
  return { news, seen: keep };
}

/**
 * A look paired with a decide (`for`, T46/T54) is one card answered in two steps, so the pair is one notification (T82):
 * both new in the same poll: one, worded for the pair (a "Look + decide" at the look's id); one half announced before
 * (a decide a poll ahead of its look, or a re-posted look for a decide already announced): the other half is silent.
 * Both are still remembered. Unpaired items are untouched.
 * @param {{ key: string, kind: string, id: string, for?: string }[]} news @param {string[] | null} seen
 */
export function paired(news, seen) {
  const before = new Set(seen ?? []);
  const drop = new Set(), out = [];
  for (const i of news) {
    if (i.kind !== "Look" || !i.for) { out.push(i); continue; }
    const decide = news.find(d => d.kind === "Decide" && d.id === i.for);
    if (before.has(`Decide:${i.for}`)) drop.add(i);
    else if (decide) { drop.add(decide); out.push({ ...i, kind: "Look + decide" }); }
    else out.push(i);
  }
  return out.filter(i => !drop.has(i));
}

/** A notification's words: "Decide · D341" and the item's title, the project's name first when the board serves several. */
export function message(item, project, several) {
  return { title: `${several ? project + ": " : ""}${item.kind} · ${item.id}`, body: item.title };
}

/**
 * Looks at each project once: announces each new item through every channel (`send`), remembers the ids.
 * @param {{ name: string, root: string, p: any }[]} list
 * @param {(n: { project: string, kind: string, id: string, title: string, body: string }) => void} send
 * @param {typeof workItems} read a project's items (the server reads them once for this and checkRepeats)
 */
export function check(list, send, read = workItems) {
  for (const { name, p } of list) {
    let items, state;
    try { state = stateFor(name); items = read(p); } catch { continue; } // a name stateFor refuses skips that project only (T911)
    const had = readJson(state + "/notified.json", null);
    const { news, seen } = fresh(items, Array.isArray(had) ? had : null);
    if (!Array.isArray(had) || news.length || seen.length !== had.length || seen.some((k, i) => k !== had[i])) {
      try { writeState(state, "notified.json", seen); } catch { continue; } // can't remember: announce nothing rather than again and again
    }
    for (const it of paired(news, Array.isArray(had) ? had : null)) {
      try { send({ project: name, kind: it.kind, id: it.id, ...message(it, name, list.length > 1) }); } catch (e) { console.error("board: notify failed:", e); }
    }
  }
}

/* ---------------- repeat alerts (T187) ---------------- */

/** How often a warning is announced again. */
export const REPEAT_MS = 60 * 60_000;
/** The Silence choices, the alerts' and the card's. */
// the Silence choices and when each ends (silence.mjs: the page reads them too)
export { SILENCES, silenceUntil } from "./silence.mjs";

const REPEAT = "repeat.json";
/** The repeat state kept for a project: { items: { key: { since, last } }, silences: { key: until } } (ms), or null. */
export function readRepeat(name) {
  const v = readJson(`${stateFor(name)}/${REPEAT}`, null);
  return v && typeof v === "object" ? { items: obj(v.items), silences: obj(v.silences) } : null;
}

/**
 * Silences `key`'s alerts until `until` (ms), or lifts its silence (`until` 0, or past). Returns "" or why not.
 * @param {string} name @param {string} key @param {number} until
 */
export function silence(name, key, until, now = Date.now()) {
  if (typeof key !== "string" || !key || key.length > 300) return "no such alert";
  if (!Number.isFinite(until) || until > now + 7 * 24 * 60 * 60_000) return "a silence ends within a week";
  let had;
  try { had = readRepeat(name) ?? { items: {}, silences: {} }; } catch (e) { return `can't save it: ${e.message}`; }
  const silences = Object.fromEntries(Object.entries(had.silences).filter(([k, t]) => k !== key && t > now));
  if (until > now) silences[key] = until;
  try { writeState(stateFor(name), REPEAT, { ...had, silences }); } catch (e) { return `can't save it: ${e.message}`; }
  return "";
}

/** Each member's latest inbox line, by name (as the board reads it). */
function latestLines(dir) {
  const out = {};
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")); } catch {}
  for (const f of files) {
    try {
      const last = latestLine(fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n").slice(-20).map(l => { try { return JSON.parse(l); } catch { return null; } }));
      if (last) out[f.slice(0, -6)] = last;
    } catch {}
  }
  return out;
}

/**
 * A project's warnings that repeat, each { key, kind, id, title, wait }: `wait` the time (ms) from first sight to the
 * first repeat: 0 for a member's block (announced at once), REPEAT_MS for an alarm (announced as new). `id` is what a
 * tap opens: the member's name or the alarm's id. Decide, Look and Run items never repeat (T222).
 */
export function blockedItems(p, { items = workItems(p), now = Date.now() } = {}) {
  const out = [];
  const people = arr(readJson(p.board, {})?.people);
  const waits = waitsOf(people, { inbox: latestLines(p.inbox), watch: readJson(p.watch, null), now });
  for (const [who, w] of Object.entries(waits)) {
    if (!w.key) continue;
    const kind = w.kind === "blocked" ? "Blocked" : w.kind === "question" ? "Question" : `Waiting on ${w.project}`;
    out.push({ key: w.key, kind, id: who, title: w.text, wait: 0 });
  }
  for (const i of items) if (i.kind === "Alarm") out.push({ key: i.key, kind: i.kind, id: i.id, title: i.title, wait: REPEAT_MS });
  return out;
}

/**
 * The blocked items to announce now, and the repeat state to keep. `had` null (the first look) announces none and
 * starts each one's clock; an item first seen later is due after its `wait`, then every REPEAT_MS after it was last
 * announced; a silence (until later than now) skips it without moving its clock, so it's announced at the silence's end
 * when an hour has passed. Items gone are forgotten; silences are kept until they end.
 * @param {{ key: string, wait: number }[]} items @param {{ items: Record<string, { since: number, last: number }>, silences: Record<string, number> } | null} had
 */
export function repeats(items, had, now = Date.now()) {
  const before = had?.items ?? {}, silences = Object.fromEntries(Object.entries(had?.silences ?? {}).filter(([, t]) => t > now));
  const kept = {}, due = [];
  for (const it of items) {
    const r = before[it.key] ?? { since: now, last: !had ? now : now - REPEAT_MS + it.wait };
    if (now - r.last >= REPEAT_MS && !(silences[it.key] > now)) { due.push(it); kept[it.key] = { since: r.since, last: now }; }
    else kept[it.key] = r;
  }
  return { due, state: { items: kept, silences } };
}

/**
 * Each project's repeat alerts, once: announces what's due through `send` (with its `key`, for the Silence actions)
 * and keeps the repeat state. A state that can't be saved announces nothing (rather than every poll).
 */
export function checkRepeats(list, send, now = Date.now(), read = workItems) {
  for (const { name, p } of list) {
    let items, had;
    try { items = blockedItems(p, { items: read(p), now }); had = readRepeat(name); } catch { continue; }
    const { due, state } = repeats(items, had, now);
    if (JSON.stringify(state) !== JSON.stringify(had)) {
      try { writeState(stateFor(name), REPEAT, state); } catch { continue; }
    }
    for (const it of due) {
      try { send({ project: name, kind: it.kind, id: it.id, key: it.key, repeat: true, ...message(it, name, list.length > 1) }); } catch (e) { console.error("board: notify failed:", e); }
    }
  }
}
