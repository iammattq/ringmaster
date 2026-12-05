#!/usr/bin/env node
// The card chat (T451, D-T447f, D-T447h): every card has a chat of its own with the card's host, a read-only Sonnet that
// answers from a card sheet the harness builds by script just before each turn. The board's `card-chat` action
// (core/board/actions.mjs) appends the designer's line here and starts the asker on a job with `card` set
// (core/asker.mjs), which streams the reply into <state>/asker/stream/<ID>.json and appends the host's line here.
//
//   <data>/card-chats/<ID>.jsonl   the thread, one line a message:
//                                  { at, from: "you" | "host", text, model?, cost?, ms?, first?, fresh?, draft?, scope? }
//                                  cost in US dollars (the result's total_cost_usd), ms the whole call, first the ms to
//                                  the first words, fresh a turn that started its session (a first turn); draft the
//                                  host's `Note for the builder:` (T452), taken off the shown text, scope when it said
//                                  `Scope: changes the brief`
//                                  { at, from: "note", text, scope?, status, member?, deliveredAt?, via? }   a note the
//                                  designer sent the builder (T452, core/card-note.mjs): status sent, held (for a Wake
//                                  or the next --back), card (no builder yet: kept for the brief) or pm (done, in review)
//   <data>/asker-sessions.json     the thread's session, keyed by the card id (asker.mjs, as a question thread's)
//   <state>/asker/sent/<ID>.json   what the session was last sent of the sheet: { session, parts }, so a resumed turn
//                                  is sent only the parts that changed (sentParts, changedParts)
//
// One message at a time on a card (round 2): a send while the designer's last line has no host line after it is
// refused (send), and a job that ends without an answer (a throw, a give-up) leaves a failed host line (settle), so
// `waiting` always means a job is on it. A "you" line older than WAIT_MS is taken for a dead job's.
//
// Nothing here reaches the member: the notes go through core/card-note.mjs (T452), from the board's Send note.
//
//   node core/card-chat.mjs sheet <ID>    print a card's sheet, as the host gets it
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CLAUDE_PROJECTS, PROJECT, projectPaths, stateFor } from "./paths.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { namesCode } from "./board/progress.mjs";
import { tail } from "./transcript.mjs";
import { withLock } from "./asker.mjs";

/** A card id: T451, F12, HF1, T50a. */
export const CARD_ID = /^[A-Z]{1,4}\d+[a-z]?$/;
/** The longest message the designer can send on a card. */
export const MAX_MESSAGE = 4000;
/** The sheet's whole size, and each part's. */
export const SHEET_MAX = 20_000;
export const CAPS = { card: 1500, brief: 7500, timeline: 3500, progress: 1500, transcript: 3000, diff: 1500, items: 1000 };
const NONE = "none yet";

export const chatsDir = (p) => path.join(p.data, "card-chats");
export const chatFile = (p, id) => path.join(chatsDir(p), `${id}.jsonl`);
/** Where a card's reply streams while it is written: { id, text, at }, gone once the host's line is saved. */
export const streamDir = (p) => path.join(stateFor(p.name), "asker", "stream");
export const streamFile = (p, id) => path.join(streamDir(p), `${id}.json`);
export const sentFile = (p, id) => path.join(stateFor(p.name), "asker", "sent", `${id}.json`);
/** How long a designer's line can wait before it's a dead job's (the asker's whole job, JOB_MS, and a minute). */
export const WAIT_MS = 4 * 15 * 60_000 + 2 * 60_000 + 30 * 60_000 + 5_000 + 60_000;
/** The host line a turn with no answer leaves. */
export const FAILED_TEXT = "I couldn't answer just now. Send it again in a minute.";

const jsonLines = (f) => { try { return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const list = (f) => { const v = readJson(f, []); return Array.isArray(v) ? v : []; };

/** A card's thread, oldest first. */
export const thread = (p, id) => jsonLines(chatFile(p, id));
/** Appends one line to a card's thread, under the asker's lock. A host line's `Note for the builder:` draft is taken off
 *  its text and kept beside it (draftOf). */
export function appendLine(p, id, line) {
  const l = line?.from === "host" && !line.failed ? { ...line, ...draftOf(line.text) } : line;
  withLock(p, () => { fs.mkdirSync(chatsDir(p), { recursive: true }); fs.appendFileSync(chatFile(p, id), JSON.stringify(l) + "\n"); });
}
/** Rewrites a card's thread's lines through `fn` (each line, its index) under the asker's lock: a held note marked sent. */
export function updateLines(p, id, fn) {
  return withLock(p, () => {
    const all = thread(p, id), out = all.map(fn);
    const f = chatFile(p, id), tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, out.map(l => JSON.stringify(l) + "\n").join(""));
    fs.renameSync(tmp, f);
    return out;
  });
}

const NOTE_LINE = /^[ \t]*[*_]*Note for the builder:?[*_]*:?[ \t]*/im;
const SCOPE_LINE = /^[ \t]*[*_]*Scope:?[*_]*:?[ \t]*changes the brief[ \t*_.]*$/im;
/** A host reply's draft for the builder (T452, CARD-HOST.md): the text after its last `Note for the builder:` line, and
 *  whether a `Scope: changes the brief` line came with it; both taken off the shown text. { text } alone when it has none. */
export function draftOf(text) {
  let s = String(text ?? ""), scope = false;
  const sm = SCOPE_LINE.exec(s);
  if (sm) { scope = true; s = (s.slice(0, sm.index) + s.slice(sm.index + sm[0].length)).replace(/\n{3,}/g, "\n\n"); }
  const found = [...s.matchAll(new RegExp(NOTE_LINE.source, "gim"))].at(-1);
  if (!found) return scope ? { text: s.trimEnd() } : { text: String(text ?? "") };
  const before = s.slice(0, found.index).trimEnd(), draft = s.slice(found.index + found[0].length).trim();
  return draft ? { text: before, draft, ...(scope ? { scope: true } : {}) } : { text: before };
}
/** The thread's last line of talk (the designer's or the host's): a note to the builder (T452) answers nothing. */
const lastTalk = (lines) => lines.findLast(l => l?.from === "you" || l?.from === "host");
/** Whether a thread waits for its host: the designer's line is its last of talk (notes aside), and younger than WAIT_MS. */
export const waits = (lines, now = Date.now()) => { const l = lastTalk(lines); return l?.from === "you" && !(now - Date.parse(l.at) > WAIT_MS); };
/** The designer's message on a card, appended unless the thread waits for its host (checked under the same lock, so two
 *  quick sends can't both pass). Returns { before } (the lines before it) or { error }. */
export function send(p, id, line) {
  return withLock(p, () => {
    const before = thread(p, id);
    if (waits(before)) return { error: `The host is still answering your last message on ${id}: send this when its reply is in` };
    fs.mkdirSync(chatsDir(p), { recursive: true });
    fs.appendFileSync(chatFile(p, id), JSON.stringify(line) + "\n");
    return { before };
  });
}
/** A card job's end: when the designer's last line still has no host line after it (notes aside), a failed host line (`extra` its
 *  spend); the stream file goes either way. Returns whether it wrote one. */
export function settle(p, id, extra = {}, at = new Date().toISOString()) {
  const wrote = withLock(p, () => {
    if (lastTalk(thread(p, id))?.from !== "you") return false;
    fs.appendFileSync(chatFile(p, id), JSON.stringify({ at, from: "host", text: FAILED_TEXT, ...extra, failed: true }) + "\n");
    return true;
  });
  try { fs.rmSync(streamFile(p, id), { force: true }); } catch {}
  return wrote;
}

/** Every card's chat in brief, for the board's state: { [id]: { n, lastAt, waiting } }; waiting while the designer's
 *  last line has no host line after it. */
export function cardChats(p) {
  let files = [];
  try { files = fs.readdirSync(chatsDir(p)).filter(f => f.endsWith(".jsonl")); } catch {}
  const out = {};
  for (const f of files) {
    const id = f.slice(0, -6), lines = jsonLines(path.join(chatsDir(p), f));
    if (!CARD_ID.test(id) || !lines.length) continue;
    const last = lines.at(-1);
    out[id] = { n: lines.length, lastAt: last.at, waiting: waits(lines) };
  }
  return out;
}

/** Whether `id` is a card on the board: in To do, Queued or taken, or with a brief. */
export const onBoard = (p, id) => CARD_ID.test(id) && (!!placeOf(p, id) || !!briefOf(p, id));

/** The asker's job for the designer's message on a card (asker.mjs answer): a resumed thread is sent the message; a
 *  fresh one (no session yet, or it was lost) the chat so far too, its failed lines left out. `before`: the thread's
 *  lines before this message. */
export function cardJob(id, text, before = []) {
  const say = `The designer says: ${text}`;
  const who = (l) => l.from === "you" ? "The designer" : l.from === "host" ? "You" : `The designer's note to the builder (${l.status})`;
  const prior = before.filter(l => l?.text && !l.failed && ["you", "host", "note"].includes(l.from)).map(l => `${who(l)}: ${l.text}${l.draft ? `\nNote for the builder: ${l.draft}` : ""}`).join("\n\n");
  return { id, thread: id, card: id, text: say, ...(prior ? { full: cap(`The chat on ${id} so far:\n\n${prior}`, SHEET_MAX, true) + `\n\n${say}` } : {}) };
}

// ---- what a resumed turn is sent ----

/** The sheet's parts by fixed names (round 3): a heading that carries a time, a path or a branch keys the same part
 *  whatever it says, so a changed heading replaces its part instead of adding one. */
const PART_NAMES = [["card", /^## The card$/], ["brief", /^## The brief\b/], ["timeline", /^## Timeline$/], ["builder", /^## The builder\b/],
  ["transcript", /^## The end of the builder's transcript\b/], ["diff", /^## What its branch changed\b/], ["items", /^## Open decides and looks$/]];
/** A sheet (and the git context, as `git`) in parts: { [name]: text }, the sheet's head line left out. */
export function sheetParts(sheet, git = "") {
  const parts = {};
  for (const chunk of String(sheet ?? "").split(/\n(?=## )/)) {
    if (!chunk.startsWith("## ")) continue;
    const h = chunk.split("\n")[0];
    parts[PART_NAMES.find(([, re]) => re.test(h))?.[0] ?? h] = chunk.trim();
  }
  if (git) parts.git = git;
  return parts;
}
/** What changed between the parts a session was last sent and now, as the prompt's lead: "" when nothing did. */
export function changedParts(before, now) {
  const changed = Object.entries(now).filter(([k, v]) => before?.[k] !== v).map(([, v]) => v);
  return changed.length ? `The card's sheet, read just now: only the parts that changed since your last turn (the rest is as you were sent it):\n\n${changed.join("\n\n")}` : "";
}
/** The parts session `session` was last sent on card `id`, or null (another session's, or none). */
export function sentParts(p, id, session) {
  const v = readJson(sentFile(p, id), null);
  return v && v.session === session && v.parts && typeof v.parts === "object" ? v.parts : null;
}
export function keepSent(p, id, session, parts) {
  try { fs.mkdirSync(path.dirname(sentFile(p, id)), { recursive: true }); writeJson(sentFile(p, id), { session, parts }); } catch {}
}

// ---- the sheet ----

/** `text` cut to `max` characters: the head kept (`end` false) or the end (`end` true), saying what was cut. */
export function cap(text, max, end = false) {
  const s = String(text ?? "");
  if (s.length <= max) return s;
  const note = `\n[… ${s.length - max + 40} characters cut]\n`;
  const keep = Math.max(0, max - note.length);
  return end ? note.trimStart() + s.slice(s.length - keep) : s.slice(0, keep) + note.trimEnd();
}
const one = (s, n = 220) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
const day = (at) => String(at ?? "").replace("T", " ").slice(0, 16);
const word = (code) => new RegExp(String.raw`(^|[^A-Za-z0-9])${code}(?![A-Za-z0-9])`);

/** The card's brief: tasks/<ID>-*.md (or a run naming it, T50-T63-….md), its path and text; null with none. */
export function briefOf(p, id) {
  let files = [];
  try { files = fs.readdirSync(path.join(p.data, "tasks")).filter(f => f.endsWith(".md")); } catch {}
  const f = files.find(x => x.startsWith(`${id}-`)) ?? files.find(x => /^([A-Z]{1,4}\d+[a-z]?-)+/.test(x) && x.split("-").includes(id));
  if (!f) return null;
  const file = path.join(p.data, "tasks", f);
  try { return { file, text: fs.readFileSync(file, "utf8") }; } catch { return null; }
}

/** The member and branch working the card, from the session registry (its task's file name leads with the id): the
 *  latest record, with when it began and when the member's next task began (0 while it's the last). null with none. */
export function memberOf(p, id) {
  const reg = readJson(path.join(stateFor(p.name), "sessions.json"), {}) ?? {};
  const leads = (task) => { const b = path.basename(String(task ?? "")); return b.startsWith(`${id}-`) || (/^([A-Z]{1,4}\d+[a-z]?-)+/.test(b) && b.split("-").includes(id)); };
  let best = null;
  for (const [name, recs] of Object.entries(reg.history ?? {})) {
    const all = (Array.isArray(recs) ? recs : []).slice().sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    all.forEach((r, i) => {
      if (!leads(r.task) || !r.branch || (best && best.at >= (r.at ?? 0))) return;
      best = { name, branch: r.branch, session: r.session, at: r.at ?? 0, until: all.slice(i + 1).find(x => x.branch !== r.branch)?.at ?? 0 };
    });
  }
  for (const [name, r] of Object.entries(reg.last ?? {})) {
    if (leads(r?.task) && r.branch && (!best || (r.at ?? 0) > best.at)) best = { name, branch: r.branch, session: r.session, at: r.at ?? 0, until: 0 };
  }
  if (!best) return null;
  const tree = (reg.members ?? []).find(m => m.name === best.name)?.tree ?? (p.team ? path.join(p.team, best.name) : "");
  return { ...best, tree };
}

/** Where the card is: its To do, Queued or taken entry ({ where, item }), or null. */
export function placeOf(p, id) {
  const data = (f) => path.join(p.data, f);
  for (const [f, where] of [["taken.json", "taken into work"], ["next.json", "Queued"], ["todo.json", "To do (an idea)"]]) {
    const item = list(data(f)).find(x => x?.id === id);
    if (item) return { where: item.finished ? "finished" : item.closed ? "closed" : where, item };
  }
  return null;
}

/** The inbox lines naming the code, every member's, with who wrote them. */
function inboxFor(p, id) {
  const dir = path.join(p.data, "inbox"), out = [];
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")); } catch {}
  const w = word(id), br = (b) => !!b && String(b).toLowerCase().split(/[/_-]/).includes(id.toLowerCase());
  for (const f of files) for (const l of jsonLines(path.join(dir, f))) if (w.test(String(l.text ?? "")) || br(l.branch)) out.push({ ...l, who: f.slice(0, -6) });
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

/** The card's timeline: made, queued, taken, finished or closed, the inbox lines naming it (started, steps, questions,
 *  send-backs, done) and decided.md's D-<ID> lines, oldest first; the newest kept when it runs long. */
export function timeline(p, id) {
  const ev = [];
  const todo = list(path.join(p.data, "todo.json")).find(x => x?.id === id);
  const next = list(path.join(p.data, "next.json")).find(x => x?.id === id);
  const taken = list(path.join(p.data, "taken.json")).find(x => x?.id === id);
  if (todo) ev.push([todo.at, "made as an idea in To do"]);
  if (next) ev.push([next.at, "queued" + (next.hold ? ` (held: ${one(next.hold.reason, 120)})` : "")]);
  if (taken) ev.push([taken.at, "taken into work by the PM"]);
  if (taken?.finished) ev.push([taken.finished.at, `finished (${taken.finished.by})`]);
  if (taken?.closed) ev.push([typeof taken.closed === "object" ? taken.closed.at : taken.at, "closed by the PM"]);
  for (const l of inboxFor(p, id)) {
    const kind = l.kind === "answer" && l.back ? "sent back" : l.kind;
    if (!["progress", "question", "sent back", "done", "blocked"].includes(kind)) continue;
    ev.push([l.at, `${l.who} ${kind === "progress" ? "" : kind + ": "}${one(l.text)}`]);
  }
  let ledger = "";
  try { ledger = fs.readFileSync(path.join(p.data, "decided.md"), "utf8"); } catch {}
  const dl = new RegExp(String.raw`^- D-${id}(?![0-9])[a-z0-9]*\b`);
  for (const line of ledger.split("\n")) if (dl.test(line)) ev.push([/· (\d{4}-\d\d-\d\d) ·/.exec(line)?.[1] ?? "", "decided: " + one(line.slice(2), 400)]);
  if (!ev.length) return NONE;
  return ev.sort((a, b) => String(a[0]).localeCompare(String(b[0]))).map(([at, t]) => `${day(at)} ${t}`).join("\n");
}

/** The member's last progress lines on this card (between its start and its next task's), newest last. */
export function progressOf(p, m, n = 5) {
  if (!m) return NONE;
  const lines = jsonLines(path.join(p.data, "inbox", `${m.name}.jsonl`))
    .filter(l => l.kind === "progress" && Date.parse(l.at) >= m.at - 60_000 && (!m.until || Date.parse(l.at) < m.until));
  return lines.length ? lines.slice(-n).map(l => `${day(l.at)} ${one(l.text, 300)}`).join("\n") : NONE;
}

/** About `max` characters from the end of the member's transcript: what it said and the tools it ran. */
export function transcriptOf(m, max = CAPS.transcript, { projects = CLAUDE_PROJECTS } = {}) {
  if (!m?.session || !m.tree) return NONE;
  const file = path.join(projects, m.tree.replace(/[^A-Za-z0-9]/g, "-"), `${m.session}.jsonl`);
  const out = [];
  let size = 0;
  for (const line of tail(file, 400_000).reverse()) {
    if (!line.includes('"assistant"')) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.isSidechain || j.message?.role !== "assistant" || !Array.isArray(j.message.content)) continue;
    for (const b of [...j.message.content].reverse()) {
      let t = "";
      if (b.type === "text" && b.text?.trim()) t = `said: ${one(b.text, 600)}`;
      else if (b.type === "tool_use") { const i = b.input ?? {}; t = `ran ${b.name}: ${one(i.description ?? i.command ?? i.file_path ?? i.pattern ?? i.prompt ?? "", 160)}`; }
      if (!t) continue;
      out.push(t); size += t.length + 1;
      if (size >= max) break;
    }
    if (size >= max) break;
  }
  return out.length ? cap(out.reverse().join("\n"), max, true) : NONE;
}

/** `git diff --stat main...<branch>` in the project, or why there's none. */
export function diffOf(p, m, run = (args) => execFileSync("git", ["-C", p.project, ...args], { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] })) {
  if (!m?.branch) return NONE;
  const has = (ref) => { try { run(["rev-parse", "--verify", "--quiet", ref]); return true; } catch { return false; } };
  try {
    if (!has(`refs/heads/${m.branch}`)) return `none: the branch ${m.branch} is gone (merged and deleted, most likely)`;
    const main = ["main", "master"].find(b => has(`refs/heads/${b}`)) ?? "HEAD";
    const stat = run(["diff", "--stat", `${main}...${m.branch}`]).trimEnd();
    return stat || `none: ${m.branch} has nothing beyond ${main} (merged, or not started)`;
  } catch { return NONE; }
}

/** The decides and looks on the queue naming the card. */
export function itemsOf(p, id) {
  const q = readJson(path.join(p.data, "decisions.json"), {}) ?? {};
  const out = [];
  for (const k of ["decide", "look"]) for (const it of Array.isArray(q[k]) ? q[k] : []) if (namesCode(it, id)) out.push(`${k} ${it.id}: ${one(it.title ?? it.q ?? it.what, 200)}`);
  return out.length ? out.join("\n") : NONE;
}

/** The card's sheet, built by script, at most SHEET_MAX characters, each part capped. `deps` stubs git and the
 *  transcripts folder for the tests. */
export function cardSheet(p, id, deps = {}) {
  const place = placeOf(p, id), brief = briefOf(p, id), found = memberOf(p, id);
  // the registry's record is re-written on every resume: the card's work began when it was taken, if that's earlier
  const taken = place?.item && Date.parse(place.item.at);
  const m = found && taken && taken < found.at && (!found.until || taken < found.until) ? { ...found, at: taken } : found;
  const card = place
    ? [`${id} · ${place.where}`, one(place.item.text, 1200), place.item.category ? `category: ${place.item.category}` : "", place.item.hold ? `held: ${one(place.item.hold.reason, 200)}` : "",
      Array.isArray(place.item.images) && place.item.images.length ? `images: ${place.item.images.map(i => path.join(p.data, i)).join(", ")}` : ""].filter(Boolean).join("\n")
    : `${id} · not in To do, Queued or taken`;
  const member = m ? `${m.name} on ${m.branch}, since ${day(new Date(m.at).toISOString())}${m.until ? ` (it has moved on since ${day(new Date(m.until).toISOString())})` : ""}` : NONE;
  const parts = [
    ["The card", cap(card, CAPS.card)],
    [`The brief${brief ? ` (${path.relative(p.data, brief.file)})` : ""}`, brief ? cap(brief.text.trim(), CAPS.brief) : NONE],
    ["Timeline", cap(timeline(p, id), CAPS.timeline, true)],
    [`The builder: ${member}. Its last 5 progress lines`, cap(progressOf(p, m), CAPS.progress, true)],
    ["The end of the builder's transcript (what it said and ran last; its reasoning isn't here)", transcriptOf(m, CAPS.transcript, deps)],
    [`What its branch changed (git diff --stat main...${m?.branch ?? "<branch>"})`, cap(diffOf(p, m, deps.git), CAPS.diff, true)],
    ["Open decides and looks", cap(itemsOf(p, id), CAPS.items)],
  ];
  const head = `The card sheet for ${id}, built by the harness just now:`;
  return cap([head, ...parts.map(([h, b]) => `## ${h}\n${b}`)].join("\n\n"), SHEET_MAX);
}

function main() {
  const [cmd, id] = process.argv.slice(2);
  if (cmd !== "sheet" || !id || !CARD_ID.test(id)) { console.error("usage: node core/card-chat.mjs sheet <ID>"); process.exit(2); }
  if (!PROJECT) { console.error("card-chat: no project here"); process.exit(2); }
  const sheet = cardSheet(projectPaths(PROJECT), id);
  process.stdout.write(sheet + "\n");
  console.error(`(${sheet.length.toLocaleString("en-CA")} characters)`);
}

if (isMain(import.meta.url)) main();
