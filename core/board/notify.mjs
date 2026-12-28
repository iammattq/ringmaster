// Notifications (T59, D341): each item new in a project's Your work (a decide, look or run, an alarm, an answer) is
// announced once, on the laptop's desktop (desktop.mjs) and the phone (push.mjs, apns.mjs). The board server polls every
// project it serves, page open or not. The ids announced are kept in the project's state folder (notified.json), so no
// update or restart repeats one; the first look at a project (no file yet) only remembers what is there.
//
// Repeat alerts (T187): a warning is announced every hour (REPEAT_MS) until it clears: a member's blocker, its question
// once it's the designer's (asks.mjs), a member parked on another project (waiting.mjs), and an alarm (an hour after its
// first announcement above). A Decide, Look or Run is a decision and never repeats (T222). A silence stops an item's
// alerts, not the item. repeat.json keeps when each was seen and announced, and the silences; the first look starts each hour.
import { gateFor } from "../looks.mjs";
import { loginRuns } from "../pm-login-alarm.mjs";
import { stateFor } from "../paths.mjs";
import { answerNew, answerWaits, toldNew, toldNews, workNews } from "./unread.mjs";
import { withTold } from "../asker.mjs";
import { cardAnswers } from "../card-chat.mjs";
import { chatOf, runsOf } from "../discovery.mjs";
import { parseOptions } from "./options.mjs";
import { notDismissed, readJson, writeState } from "../queue-lib.mjs";
import { latestLine } from "./asks.mjs";
import { waitsOf } from "./waiting.mjs";
import fs from "node:fs";
import path from "node:path";

/** The most ids remembered per project: today's items always, then the latest gone ones. */
export const KEEP = 1000;

const arr = (v) => (Array.isArray(v) ? v : []);
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

const LEAD = /^\s*(?:(?:>|(?:[-*+]|\d{1,2}[.)]|#{1,6})\s(?:\s*\[[ xX]\]\s)?)\s*)+/, LINK = /!?\[([^\]]*)\](?:\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])|<(https?:[^\s>]+)>/g;
/** A line of Markdown as plain words (T1106): a mark in code, escaped, unpaired or inside a word (`src/**`, 2 ** 8, a_b_c) is the text's own. */
function plainLine(line) {
  const kept = [], keep = (c) => `\0${kept.push(c) - 1}\0`;
  const s = line.replace(LEAD, "").replace(/\\([!-/:-@[-`{-~])|(`+)(.+?)\2/g, (_, e, _t, c) => keep(e ?? c)).replace(LINK, (_, w, u) => w ?? u)
    .replace(/\*\*(?![\s/])(.+?)(?<![\s/])\*\*/g, "$1").replace(/^\*\*(?![\s/])|`/g, "").replace(/(?<![\w/*])(\*|_{1,2})(?![\s.])([^*_]+)(?<!\s)\1(?!\w|\/|\.\w)/g, "$2");
  return s.replace(/\0(\d+)\0/g, (_, i) => kept[i] ?? "").replace(/\s+/g, " ").trim();
}
/** An answer's words in a notification (T1106): its first line that has any, above its `Options:` block. */
export function answerWords(text) {
  const { body, options } = parseOptions(text);
  for (const l of (options.length ? body : String(text)).split("\n")) {
    const s = /^\s*(```|~~~)/.test(l) ? "" : plainLine(l.slice(0, 2000));
    if (/[\p{L}\p{N}]/u.test(s)) return s.length > 200 ? `${s.slice(0, 199).replace(/\s+\S{0,40}$|[\ud800-\udbff]$/, "")}…` : s;
  }
  return "Your question is answered";
}

/**
 * A project's Your work, as the board shows it (state.mjs, board/src/model.tsx): the decides, looks (past the look gate)
 * and runs not yet answered, the alarms not dismissed, and the answers to the designer's questions not yet done (T49).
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
  const runs = notDismissed([...arr(readJson(p.watch, null)?.runs), ...loginRuns(stateFor(p.name))], readJson(p.dismissed, []));
  for (const r of runs) add("Alarm", r?.id, r?.title ?? r?.what);
  // the answers to the designer's questions (T49), as many as For you holds: until they act on one (T1048). A Brainstorm's
  // is never there, so it is here only while it's new: not one they had seen before their last message, which clears `opened` (T1106)
  if (p.questions) {
    const qa = obj(readJson(p.questionAnswers, {}));
    // a response's answer (T105) is open while its thread's first question is; a Make an idea (or Make a task, T251) turn's reply is a card, not an answer; a Summarize turn's (T508) is a concept draft in the thread
    const qs = arr(readJson(p.questions, [])), byId = new Map(qs.map(q => [q?.id, q])), said = qs.filter(q => q && !q.makeIdea && !q.makeTask && !q.makeStudy && !q.makeConcept);
    // (For you holds a thread by its last message: an answer they have replied to isn't waiting)
    const last = new Map(said.map(q => [q.followUp ?? q.id, q]));
    for (const q of said) {
      const first = q.followUp ? byId.get(q.followUp) : q;
      if (first && (first.brainstorm ? answerNew(first, qa[q.id]) && !(Date.parse(qa[q.id].at) <= Date.parse(first.seen)) : last.get(first.id) === q && answerWaits(first, qa[q.id])) && !q.dismissed && typeof qa[q.id]?.text === "string") add("Answer", q.id, answerWords(qa[q.id].text));
    }
    // the PM's answer to words sent from a chat (T1107), by the same rule
    for (const q of said) {
      const c = !q.followUp && q.picked && { ...q, picks: withTold(p, q.picked), thread: [last.get(q.id)] }, t = c && toldNews(c);
      if (t && !q.dismissed && (toldNew(c) || (!q.brainstorm && answerWaits(q, t)))) out.push({ key: `Answer:${q.id}@${t.at}`, kind: "Answer", id: q.id, title: `The PM: ${answerWords(t.text)}` });
    }
    // a page a discovery worker left in a chat, or its stop by itself (T1031): the same rule as the page's unread list
    const runs = runsOf(p);
    for (const q of qs) {
      const w = q && !q.followUp && workNews({ ...q, work: runs.filter(r => chatOf(r) === q.id) });
      // (Make a study titles its run with the designer's own first line, questions.mjs studyAsk: not said back to them)
      const own = w && String(byId.get(w.idea)?.text ?? "").split("\n")[0].slice(0, 100).replace(/\s+/g, " ").trim() === w.title;
      if (w) out.push({ key: `Answer:${q.id}@${w.id}`, kind: "Answer", id: q.id, title: `${own ? "Your study" : w.title} ${w.state === "done" ? "is ready" : "stopped"}` });
    }
    // and an answer in a card's chat, each announced once
    for (const c of cardAnswers(p)) out.push({ key: `Answer:${c.id}@${c.at}`, kind: "Answer", id: c.id, title: answerWords(c.text) });
  }
  return out;
}

/** The items not announced before, and what to remember now. `seen` null (the first look at a project) announces none.
 * @param {{ key: string }[]} items @param {string[] | null} seen */
export function fresh(items, seen) {
  const before = new Set(seen ?? items.map(i => i.key));
  const news = items.filter(i => !before.has(i.key));
  const now = items.map(i => i.key);
  const keep = [...now, ...(seen ?? []).filter(k => !now.includes(k))].slice(0, Math.max(KEEP, now.length));
  return { news, seen: keep };
}

/**
 * A look paired with a decide (`for`, T46/T54) is one card, so one notification (T82): both new in the same poll: a
 * "Look + decide" at the look's id; one half announced before: the other is silent. Both are still remembered.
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

export const REPEAT_MS = 60 * 60_000;
// the Silence choices and when each ends (silence.mjs: the page reads them too)
export { SILENCES, silenceUntil } from "./silence.mjs";

const REPEAT = "repeat.json";
/** The repeat state kept for a project: { items: { key: { since, last } }, silences: { key: until } } (ms), or null. */
export function readRepeat(name) {
  const v = readJson(`${stateFor(name)}/${REPEAT}`, null);
  return v && typeof v === "object" ? { items: obj(v.items), silences: obj(v.silences) } : null;
}

/** Silences `key`'s alerts until `until` (ms), or lifts its silence (`until` 0, or past). Returns "" or why not.
 * @param {string} name @param {string} key @param {number} until */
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
 * A project's warnings that repeat, each { key, kind, id, title, wait }: `wait` (ms) from first sight to the first repeat:
 * 0 for a member's block, REPEAT_MS for an alarm (announced as new). `id` is what a tap opens: the member or the alarm.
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
 * The blocked items to announce now, and the repeat state to keep. `had` null (the first look) announces none; an item
 * first seen later is due after its `wait`, then every REPEAT_MS; a silence skips it without moving its clock, so it's
 * announced at the silence's end when an hour has passed. Items gone are forgotten; silences are kept until they end.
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

/** Announces each project's due repeat alerts through `send` (with `key`, for Silence); none when the state can't be saved. */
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
