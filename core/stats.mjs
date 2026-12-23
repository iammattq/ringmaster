#!/usr/bin/env node
// Time, tokens and cost per finished task (T40, D296), from the members' Claude transcripts. Worked out once, when a
// member reports done (core/report.sh), or by the backfill; kept in <data>/stats/<ID>.json; the Completed tab reads
// the files (core/board/completed.mjs). Nothing here runs on a board push.
//
// - A session's task: the task ID in the first message that hands it one, `ringmaster team`'s opening prompt or the PM's
//   message ("Your task is T40", "T23 is yours", a brief path ".../tasks/LV5-drag-tilt.md"), else the registry's brief
//   for the session or its worktree. One job per member session, so a session
//   belongs to one task; a task may span several sessions and members (LY4: fable, then eng1).
// - The window: from that first message (the earliest across the task's sessions) to the done.
// - Wall time: the window. Active time: the gaps under 5 minutes between consecutive transcript lines in the window.
// - Tokens: each assistant reply once (Claude Code writes a line per content block, each with the reply's usage), by
//   model: input, output, cache write (5-minute and 1-hour, priced apart), cache read, and fresh (input + cache write). Sub-agents' transcripts
//   (<session>/subagents/*.jsonl) count toward their session. The PM's own transcripts are never read here: only members'
//   worktrees (the PM's cost per card is T475's ledger, `stats replies`).
// - Cost: PRICES, per model. A model not in the table leaves the cost unknown (null), never a guess.
//
// - Rounds (T472): each time a card's stats are worked out they're also appended, one object a line, oldest first, to
//   <data>/stats/<ID>.rounds.jsonl, so the earlier rounds survive <ID>.json's overwrite. Every line's window runs from
//   the card's first handover, so one round's cost is the difference between two consecutive lines. report.sh's done
//   appends `source: "done"`; a merge that finishes a card already holding <ID>.json appends a last `source: "merge"`
//   line ending at the merge (core/merge.mjs, detached), never rewriting <ID>.json; `stats rounds` builds them for merged
//   cards from the inbox's done lines. readStats (core/board/completed.mjs) reads only *.json, so it never sees them.
//
// - Stamp (T467): the card's launches (core/stamps.mjs, from the metrics events log) and what its main-thread replies ran
//   on (each reply's message.model and top-level effort, sub-agents left out), the model and effort most replies used,
//   and the experiment and side the first launch naming them gave.
//
//   node core/stats.mjs done <name> <text>   report.sh's done: the task named in <text> (or <name>'s `now`), until now
//   ringmaster stats backfill [--dry] [--force]  stats for merged cards (releases.json items, the board's done lines)
//                                                that have none; --force writes them all again
//   ringmaster stats rounds [--dry]              the rounds merged and in-progress cards lack: a `backfill` line for
//                                                each inbox done leading with the card's code that has none, and one at
//                                                taken.json's finished.at when later and missing (`merge` when a merge
//                                                finished it), put in by time; the lines already there kept as they are
//   node core/stats.mjs snap <ID> [--source merge] [--until <iso>]   the merge's: one round appended, <ID>.json untouched
//   ringmaster stats looks [--days n] [--json]   each answered look of the last n days (30) with its card, verdict,
//                                                model, effort, experiment and side (core/stamps.mjs lookVerdicts)
//   ringmaster stats replies [--dry]             the ledger of replies, <data>/stats/replies.jsonl (T475,
//                                                core/card-cost.mjs): the PM's, its sub-agents' and the members' replies
//                                                it lacks, each tagged with its card; a merge runs it detached
//                                                (--after-merge: only once the ledger exists)
//   ringmaster stats fast [--days n] [--cards ID…] [--json]  per card: build time (first launch to first done),
//                                                done-to-merged, rounds (T515); medians underneath
//   ringmaster stats cost [--card ID] [--days n] [--json]  each card's members', PM's and reviewers' cost and each
//                                                round's price; over the cards finished in the last n days (30) median
//                                                and p90, PM vs members per day, context per reply, the PM's untagged $
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { memo } from "./memo.mjs";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { lookVerdicts, readEvents, stampFor } from "./stamps.mjs";

/** $ per million tokens, from the claude-api skill (Claude Code 2.1.330; its model table cached 2026-11-03). Cache
 *  writes: 1.25× input for 5 minutes, 2× for 1 hour. Haiku 5.5 costs more past 100K tokens of prompt (`over`). Fast
 *  mode (usage.speed "fast") costs `fast` times as much; a fast reply on a model without it leaves the cost unknown. */
export const PRICES_AT = "2026-11-03";
export const PRICES = {
  "claude-fable-5-2": { input: 8, output: 40, write5m: 10, write1h: 16, read: 0.2, fast: 2 },
  "claude-opus-5-5": { input: 4, output: 20, write5m: 5, write1h: 8, read: 0.2, fast: 2 },
  "claude-sonnet-5-5": { input: 2, output: 10, write5m: 2.5, write1h: 4, read: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, write5m: 0.125, write1h: 0.2, read: 0.01,
    over: { prompt: 100_000, input: 0.5, output: 2.5, write5m: 0.625, write1h: 1, read: 0.05 } },
};
/** A gap longer than this between two transcript lines is time away, not work. */
export const IDLE_GAP_MS = 5 * 60_000;

/** A task ID: letters then digits ("T40", "HF2", "LY4", "CO1a"). Decisions (D…), card numbers (F…, Q…) aren't tasks. */
const ID = /\b([A-Z]{1,4}\d+[a-z]?)\b/g;
const notTask = (id) => /^(D|F|Q)\d+$/.test(id);
/** The task IDs a text names, in order. */
export const taskIds = memo(text => [...text.matchAll(ID)].map(m => m[1]).filter(id => !notTask(id)));
/** The ID a member's line leads with ("HF1: four fixes", "LY4 review fixes …"), or null. */
export const leadingId = (text) => { const m = /^\s*([A-Z]{1,4}\d+[a-z]?)\b/.exec(String(text)); return m && !notTask(m[1]) ? m[1] : null; };

/** The task a PM message hands over, or null. */
export function briefId(text) {
  const t = String(text);
  return /Your task is ([A-Z]{1,4}\d+[a-z]?)\b/.exec(t)?.[1]
    ?? /(?:^|>\s*|message:\s*)([A-Z]{1,4}\d+[a-z]?) is yours\b/m.exec(t)?.[1]
    ?? /\/tasks\/([A-Z]{1,4}\d+[a-z]?)-[^\s/]*\.md/.exec(t)?.[1]
    ?? null;
}

/** Claude Code's folder for a worktree's transcripts. */
export const transcriptDir = (tree, root = os.homedir() + "/.claude/projects") => `${root}/${tree.replace(/[^A-Za-z0-9]/g, "-")}`;

/** Each line of a file, read a megabyte at a time so a transcript is never held whole (T430: the members' transcripts
 *  run to gigabytes, and reading them whole ran node out of memory). `each` returning false stops the reading. A file
 *  that can't be read (a folder named *.jsonl) gives no lines, as before. */
export function eachLine(file, each) {
  let fd;
  try { fd = fs.openSync(file, "r"); } catch { return; }
  try {
    const buf = Buffer.alloc(1 << 20), dec = new StringDecoder("utf8");
    let part = [], n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      const text = dec.write(buf.subarray(0, n));
      let i = 0, j;
      while ((j = text.indexOf("\n", i)) !== -1) {
        part.push(text.slice(i, j)); i = j + 1;
        const l = part.join(""); part = [];
        if (l && each(l) === false) return;
      }
      if (i < text.length) part.push(text.slice(i));
    }
    const l = part.join("") + dec.end();
    if (l) each(l);
  } catch { return; } finally { fs.closeSync(fd); }
}
/** The fields stats reads from a transcript line, the rest dropped (T430): type, timestamp, isSidechain, and for a
 *  reply its uuid, effort (T467) and message.id, .model and .usage. A user line's text is read for the handover as it
 *  streams by, never kept. */
const slim = (l) => {
  const o = { type: l.type, timestamp: l.timestamp, isSidechain: l.isSidechain };
  if (l.type === "assistant") { o.uuid = l.uuid; o.effort = l.effort; const m = l.message; if (m) o.message = { id: m.id, model: m.model, usage: m.usage }; }
  return o;
};
export const userText = (l) => {
  const c = l?.message?.content;
  return typeof c === "string" ? c : Array.isArray(c) ? c.filter(b => b?.type === "text").map(b => b.text).join("\n") : "";
};

/** A message that hands a member its task: the PM's cross-session message, or `ringmaster team`'s opening prompt
 *  ("You are ringmaster-eng1 (eng1 on the board) on the … team … Read …/tasks/T177-….md"), how every task has been
 *  handed since 2026-11-23 (T41's launch). Reading only the first made every task since then keep no stats. */
export const HANDOVER = /<cross-session-message|Another Claude session sent a message|^You are \S+ \(\S+ on the board\) on the /;

/**
 * The sessions in a transcript folder: { file, id, lines, handed, task, taskAt }. `handed`: a handover was found (its
 * brief may still be no card's, a review's "T177R-…"). `task` is the ID in the first message that
 * hands a task over (HANDOVER), `taskAt` that message's time; both null when there is none. Sub-agents' lines join their
 * session's. Read a line at a time; `lean` keeps only the fields stats reads (slim), and `task` stops reading a session
 * at a handover that names another card, its lines left empty. `skip(file)` true leaves a session out unread (T475's
 * replies: one last written long before the ledger's newest reply).
 */
export function sessions(dir, { lean = false, task: want = null, skip = null } = {}) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl") && !skip?.(`${dir}/${f}`)); } catch { return []; }
  return files.map(f => {
    const id = f.slice(0, -6), lines = [];
    let first = null, other = false;
    const read = (file) => eachLine(file, (text) => {
      let l;
      try { l = JSON.parse(text); } catch { return; }
      if (!l || typeof l !== "object") return;
      if (!first && l.type === "user" && !l.isSidechain) {
        const t = userText(l);
        if (HANDOVER.test(t)) {
          first = { task: briefId(t), at: l.timestamp ?? null };
          // a handover naming no card (a review's brief) reads on: the registry may still give the session its task
          if (want && first.task && first.task !== want) { other = true; return false; }
        }
      }
      lines.push(lean ? slim(l) : l);
    });
    read(`${dir}/${f}`);
    const sub = `${dir}/${id}/subagents`;
    if (!other) try { for (const s of fs.readdirSync(sub)) if (!other && s.endsWith(".jsonl")) read(`${sub}/${s}`); } catch {}
    const task = first?.task ?? null;
    return { file: `${dir}/${f}`, id, lines: other ? [] : lines, handed: !!first, task, taskAt: task ? first.at : null };
  });
}

/** Tokens by kind. `fresh` is the prompt the model read anew, input + cache write (the metrics' "fresh input",
 *  private/specs/T177-plan.md); cache reads stay apart, never in it. */
const zero = () => ({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0, fresh: 0 });
const add = (a, b) => { for (const k of Object.keys(a)) a[k] += b[k] ?? 0; return a; };
const round = (n) => Math.round(n * 1e6) / 1e6;

/** One reply's cost in $, or null for a model not in PRICES. */
export function replyCost(model, u, prices = PRICES) {
  const p0 = prices[model];
  if (!p0) return null;
  const w = u.cache_creation_input_tokens ?? 0;
  const w1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  const w5m = u.cache_creation ? (u.cache_creation.ephemeral_5m_input_tokens ?? 0) : w; // no breakdown: 5-minute
  const prompt = (u.input_tokens ?? 0) + w + (u.cache_read_input_tokens ?? 0);
  const p = p0.over && prompt > p0.over.prompt ? p0.over : p0;
  const speed = u.speed === "fast" ? p0.fast ?? null : 1;
  if (speed === null) return null;
  return speed * ((u.input_tokens ?? 0) * p.input + (u.output_tokens ?? 0) * p.output + w5m * p.write5m + w1h * p.write1h + (u.cache_read_input_tokens ?? 0) * p.read) / 1e6;
}

/**
 * Times, tokens and cost of transcript lines between `from` and `to` (ISO or ms).
 * @returns {{ wallMs: number, activeMs: number, tokens: ReturnType<typeof zero>, models: Record<string, { tokens: ReturnType<typeof zero>, cost: number|null }>, cost: number|null }}
 */
export function measure(lines, { from, to, prices = PRICES }) {
  const a = typeof from === "number" ? from : Date.parse(from), b = typeof to === "number" ? to : Date.parse(to);
  const inside = lines.filter(l => { const t = Date.parse(l.timestamp ?? ""); return t >= a && t <= b; });
  const times = inside.map(l => Date.parse(l.timestamp)).sort((x, y) => x - y);
  let activeMs = 0;
  for (let i = 1; i < times.length; i++) { const g = times[i] - times[i - 1]; if (g < IDLE_GAP_MS) activeMs += g; }
  // a reply's usage repeats on each of its lines; the last one is the final count
  const replies = new Map();
  for (const l of inside) {
    const m = l.message;
    if (l.type !== "assistant" || !m?.usage || !m.model || m.model === "<synthetic>") continue;
    replies.set(m.id ?? l.uuid, m);
  }
  const models = {}, tokens = zero();
  for (const m of replies.values()) {
    const u = m.usage, t = { input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0 };
    t.fresh = t.input + t.cacheWrite;
    const x = (models[m.model] ??= { tokens: zero(), cost: 0 });
    add(x.tokens, t); add(tokens, t);
    const c = replyCost(m.model, u, prices);
    x.cost = c === null || x.cost === null ? null : x.cost + c;
  }
  let cost = 0;
  for (const x of Object.values(models)) { if (x.cost !== null) x.cost = round(x.cost); cost = x.cost === null || cost === null ? null : cost + x.cost; }
  return { wallMs: Math.max(0, b - a), activeMs, tokens, models, cost: cost === null ? null : round(cost) };
}

/**
 * What the main thread's replies between `from` and `to` ran on (T467): { models: {id: n}, efforts: {level: n} }, each
 * reply once. Sub-agents' replies (isSidechain) are left out; a reply with no effort counts only toward its model.
 */
export function ranOn(lines, { from, to }) {
  const a = typeof from === "number" ? from : Date.parse(from), b = typeof to === "number" ? to : Date.parse(to);
  const replies = new Map();
  for (const l of lines) {
    const m = l.message, t = Date.parse(l.timestamp ?? "");
    if (l.type !== "assistant" || l.isSidechain || !m?.model || m.model === "<synthetic>" || !(t >= a && t <= b)) continue;
    replies.set(m.id ?? l.uuid, { model: m.model, effort: l.effort ?? null });
  }
  const models = {}, efforts = {};
  for (const r of replies.values()) {
    models[r.model] = (models[r.model] ?? 0) + 1;
    if (r.effort) efforts[r.effort] = (efforts[r.effort] ?? 0) + 1;
  }
  return { models, efforts };
}
/** The key with the highest count, or null. */
const most = (counts) => Object.entries(counts).sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;

/** A card's stamp (T467): its launches (from the events log's lines) and what its replies ran on. */
export function stampOf(id, events, ran) {
  const launches = stampFor(events, id);
  return { launches, ran, model: most(ran.models), effort: most(ran.efforts), experiment: launches.find(l => l.experiment)?.experiment ?? null, side: launches.find(l => l.side)?.side ?? null };
}

/**
 * A task's stats from the sessions given (each { who, task, taskAt, lines }), until `until`; null when no session has
 * the task.
 */
export function taskStats(id, all, { until, source = "done", now = new Date(), events = null } = {}) {
  const mine = all.filter(s => s.task === id && s.taskAt);
  if (!mine.length) return null;
  const from = mine.map(s => s.taskAt).sort()[0];
  const to = until ?? mine.flatMap(s => s.lines.map(l => l.timestamp).filter(Boolean)).sort().at(-1);
  const lines = mine.flatMap(s => s.lines);
  const m = measure(lines, { from, to });
  // the stamp (T467) when the events log is given
  const stamp = events ? { stamp: stampOf(id, events, ranOn(lines, { from, to })) } : {};
  return { v: 1, id, members: [...new Set(mine.map(s => s.who))], sessions: mine.length, from, to: new Date(to).toISOString(), ...m, pricesAt: PRICES_AT, source, at: now.toISOString(), ...stamp };
}

/** Appends one round (T472): `stats` as one line of <statsDir>/<ID>.rounds.jsonl, in a single write. O_APPEND only
 *  stops two appends at once overwriting each other; that each line lands whole, never interleaved, rests on Linux
 *  taking the inode's write lock for the whole write on a local file system (the test's 4 processes × 200 × 8 KB
 *  lines back it). */
export function appendRound(statsDir, stats) {
  fs.mkdirSync(statsDir, { recursive: true });
  fs.appendFileSync(`${statsDir}/${stats.id}.rounds.jsonl`, JSON.stringify(stats) + "\n");
}
export const roundsFile = (statsDir, id) => `${statsDir}/${id}.rounds.jsonl`;

/** A brief path's task ID ("private/tasks/T177-metrics-stats.md" → "T177"), or null. */
export const briefPathId = (t) => /(?:^|\/)([A-Z]{1,4}\d+[a-z]?)-[^/]*\.md$/.exec(String(t ?? ""))?.[1] ?? null;

/**
 * Every member session the project's transcripts hold: its team folder's worktrees and the board's trees. A session
 * with no handover in its transcript (an opening prompt replaced with PROMPT=) takes its task from the registry
 * (core/sessions.mjs): the conversation recorded for it in `history`, else, for a session with no handover at all, the
 * live member whose worktree it's in, opened before the session's first line.
 *
 * Only what stats reads is kept, a session at a time (T430): `task` (report.sh's done) keeps that task's sessions'
 * lines and stops reading a session at a handover naming another; `keep(session)` (the backfill's) says whose lines to
 * keep once a session is read; `whole` (a Set of members) reads those members' sessions through and keeps them with
 * `task`, so byDoneLines can move one to the task (the merge's snap, T472). A session not kept is still listed, with its task and no lines; one read through also
 * keeps its `span` (first and last times), one `task` cut off at its handover has none. `skip(file, who)` leaves a
 * session out unread (sessions).
 */
export function teamSessions({ team, trees = [], root = os.homedir() + "/.claude/projects", registry = [], history = {}, task = null, keep = null, whole = null, skip = null }) {
  const dirs = new Map(); // transcript folder -> who
  const prefix = team ? transcriptDir(team, root) + "-" : null;
  let names = [];
  try { names = fs.readdirSync(root); } catch {}
  if (prefix) for (const n of names) if (`${root}/${n}`.startsWith(prefix)) dirs.set(`${root}/${n}`, `${root}/${n}`.slice(prefix.length));
  for (const t of trees) dirs.set(transcriptDir(t, root), path.basename(t));
  const recorded = new Map(Object.values(history).flat().filter(h => h?.session).map(h => [h.session, h.task]));
  const out = [];
  for (const [dir, who] of dirs) for (const s of sessions(dir, { lean: true, task: whole?.has(who) ? null : task, skip: skip && ((f) => skip(f, who)) })) {
    if (!s.task) {
      // Claude Code's first lines (custom-title, agent-name, mode) carry no time: the session starts at its first timed line
      const start = s.lines.find(l => l.timestamp)?.timestamp ?? null;
      // the worktree's live member only for a session with no handover at all: one handed a review brief or another
      // prompt isn't the member's task, and taking it would be a guess
      const e = !s.handed && start && registry.find(r => transcriptDir(r.tree, root) === dir && r.task && r.started <= Date.parse(start));
      const id = briefPathId(recorded.get(s.id)) ?? (e ? briefPathId(e.task) : null);
      if (id) { s.task = id; s.taskAt = start; }
    }
    const one = { ...s, who };
    if ((task && one.task !== task && !whole?.has(who)) || (keep && !keep(one))) {
      // its first and last times stay, so the backfill still sees whose done lines fall inside it (byDoneLines)
      const ts = one.lines.map(l => l.timestamp).filter(Boolean).sort();
      if (ts.length) one.span = [ts[0], ts.at(-1)];
      one.lines = [];
    }
    out.push(one);
  }
  return out;
}

export const readInbox = (dir) => {
  const out = [];
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")); } catch {}
  for (const f of files) for (const l of fs.readFileSync(`${dir}/${f}`, "utf8").split("\n")) { if (!l) continue; try { out.push({ ...JSON.parse(l), who: f.slice(0, -6) }); } catch {} }
  return out;
};

/** A card code on its own: a task ID, not a commit hash, a fix card (F1) or a version (V0, from "V0.6.0"). */
const isCode = (x) => /^[A-Z]{1,4}\d+[a-z]?$/.test(String(x)) && !notTask(x) && !/^V\d+$/.test(x);
/** The card a done line merged: the first code in its last parenthesis ("… (T51, T53, eng34)" → T51), else the first
 *  code in the line; the others it names are only mentioned. Decision and look IDs ("D-T176m", "L-T174") and versions
 *  ("V0.6.0") aren't cards. */
export function doneCode(line) {
  const t = String(line).replace(/\b[A-Z]+-[A-Za-z0-9]+|\b[Vv]\d+(\.\d+)+/g, "");
  const paren = [...t.matchAll(/\(([^()]*)\)/g)].at(-1)?.[1];
  return (paren && taskIds(paren).find(isCode)) ?? taskIds(t).find(isCode) ?? null;
}
/** The merged cards: the codes in releases.json's items, then the card each of the board's done lines merged, each
 *  once, in that order. */
export function mergedCodes({ releases = [], done = [] }) {
  const out = [];
  const take = (c) => { if (c && isCode(c) && !out.includes(c)) out.push(c); };
  for (const r of releases) for (const c of r.items ?? []) take(c);
  for (const l of done) take(doneCode(l));
  return out;
}

/**
 * The sessions with each one's task as its member's own done lines say: a session whose done lines (its member's inbox,
 * inside the session's span) all lead with one other code was that card's, its brief misnamed (MP1's was
 * T46-member-pool.md). Returns { all, moved: [{ who, from, to }] }.
 */
export function byDoneLines(all, inbox) {
  const moved = [];
  const out = all.map(s => {
    if (!s.task) return s;
    const ts = s.span ?? s.lines.map(l => l.timestamp).filter(Boolean).sort();
    const ids = new Set(inbox.filter(l => l.who === s.who && l.kind === "done" && l.at >= ts[0] && l.at <= ts.at(-1)).map(l => leadingId(l.text)).filter(Boolean));
    const [to] = ids;
    if (ids.size !== 1 || to === s.task) return s;
    moved.push({ who: s.who, from: s.task, to });
    return { ...s, task: to };
  });
  return { all: out, moved };
}

/**
 * Stats for merged cards that have none (all of them with `force`). Returns { wrote: [{ id, stats }], kept: [id],
 * missed: [{ id, why }], moved }. A card's sessions: those handed it (teamSessions), as their done lines say (byDoneLines). Its end: the latest inbox done that leads
 * with its code, else the sessions' last line. `recorded`: codes the registry recorded a conversation for, so a card
 * whose transcripts are gone says so.
 */
export function backfill({ codes, statsDir, inboxDir, all: given, recorded = new Set(), force = false, dry = false, now = new Date(), events = [] }) {
  const inbox = readInbox(inboxDir).filter(l => l.kind === "done");
  const { all, moved } = byDoneLines(given, inbox);
  const have = new Set(all.filter(s => s.task && s.taskAt).map(s => s.task));
  const wrote = [], kept = [], missed = [];
  for (const id of codes) {
    if (!force && fs.existsSync(`${statsDir}/${id}.json`)) { kept.push(id); continue; }
    if (!have.has(id)) {
      missed.push({ id, why: recorded.has(id) ? "its member's transcripts are gone (the registry recorded a conversation for it)" : "no member session was handed it: the PM's own work, or its transcripts are gone" });
      continue;
    }
    const ends = inbox.filter(l => leadingId(l.text) === id).map(l => l.at).sort();
    const stats = taskStats(id, all, { until: ends.at(-1), source: "backfill", now, events });
    if (!ends.length) stats.note = "no done in the inbox: the window ends at the session's last line";
    if (!dry) writeJson(`${statsDir}/${id}.json`, stats);
    wrote.push({ id, stats });
  }
  return { wrote, kept, missed, moved };
}

/** The backfill's `keep` for teamSessions: a session whose lines a card it will write needs (a card without stats, every
 *  card with `force`), its task taken as its done lines say (byDoneLines), so the rest are dropped as they're read. */
export function backfillKeep({ codes, statsDir, inboxDir, force = false }) {
  const need = new Set(codes.filter(id => force || !fs.existsSync(`${statsDir}/${id}.json`)));
  const inbox = readInbox(inboxDir).filter(l => l.kind === "done");
  return (s) => !!s.task && need.has(byDoneLines([s], inbox).all[0].task);
}

/** Rework after the last done (T472): the finish round adds more than this much cost or active time to it. Below
 *  both it's the member's tail (the reply sending the PM its line, ~$0.09). */
export const REWORK = { cost: 0.5, activeMs: 5 * 60_000 };
/** A round's tokens, all kinds. */
const tokensOf = (s) => (s ? s.tokens.input + s.tokens.output + s.tokens.cacheWrite + s.tokens.cacheRead : 0);
/** A done whose inbox line is this close before a `done` round's `to` is that round: report.sh writes the inbox line,
 *  then works the stats out. A done this recent may still be getting its round, so it's left for the next run. */
const SAME_DONE_MS = 2 * 60_000;
const donesOf = (inbox, id) => [...new Set(inbox.filter(l => leadingId(l.text) === id).map(l => l.at))].sort();
/** A card's rounds file as { lines, raw }, or null when it has none. */
function roundsOn(statsDir, id) {
  let raw;
  try { raw = fs.readFileSync(roundsFile(statsDir, id), "utf8"); } catch { return null; }
  return { raw, lines: raw.split("\n").filter(Boolean).flatMap(l => { try { return [JSON.parse(l)]; } catch { return []; } }) };
}
/** Whether `lines` hold the round of the done at `at`: a `done` round from 0 to SAME_DONE_MS after it, or a `backfill`
 *  round ending at it. A merge round never stands for a done. */
const hasDone = (lines, at) => {
  const a = Date.parse(at);
  return lines.some(l => { const t = Date.parse(l?.to ?? ""); return (l.source === "done" && t >= a && t - a <= SAME_DONE_MS) || (l.source === "backfill" && t === a); });
};
/** Whether `lines` hold the finish's round: one ending at or after it (less SAME_DONE_MS), the merge's snap included. */
const hasFinish = (lines, at) => lines.some(l => Date.parse(l?.to ?? "") >= Date.parse(at) - SAME_DONE_MS);
/** What a card lacks: the times of its dones with no round, and its finish when later than its last done and not
 *  there. `open` cards have no finish. */
function lacks({ lines, ends, fin, now }) {
  const done = ends.filter(at => Date.parse(at) <= now - SAME_DONE_MS && !hasDone(lines, at));
  const finish = fin?.at && (!ends.length || Date.parse(fin.at) > Date.parse(ends.at(-1))) && !hasFinish(lines, fin.at) ? fin : null;
  return { done, finish };
}
/** What the round after the last done adds (`last` over `prev`): `after` when it has more tokens, `rework` { cost,
 *  activeMs } when the cost is over REWORK.cost or the active time at least REWORK.activeMs; null when either round's
 *  cost is unknown, never a diff against 0. */
function reworkOf(prev, last) {
  const after = !!prev && !!last && tokensOf(last) > tokensOf(prev);
  if (!after || prev.cost === null || last.cost === null) return { after, rework: null };
  const d = { cost: round(last.cost - prev.cost), activeMs: last.activeMs - prev.activeMs };
  return { after, rework: d.cost > REWORK.cost || d.activeMs >= REWORK.activeMs ? d : null };
}
/** Writes `text()` over `file` through a rename, unless the file grew since `size()` was read (a done's append): then
 *  reads again. Returns false when it kept growing. */
function rewrite(file, size, text) {
  for (let i = 0; i < 3; i++) {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text());
    if (fs.statSync(file).size === size()) { fs.renameSync(tmp, file); return true; }
    fs.rmSync(tmp, { force: true });
  }
  return false;
}
/** `lines` and `add` together, oldest first by `to`: each new line goes after every line already there with a `to` not
 *  later than its own, so the lines already there keep their order. */
const byTo = (lines, add) => {
  const out = [...lines];
  for (const a of [...add].sort((x, y) => Date.parse(x.to) - Date.parse(y.to))) {
    let k = out.length;
    while (k > 0 && Date.parse(out[k - 1].to) > Date.parse(a.to)) k--;
    out.splice(k, 0, a);
  }
  return out;
};

/**
 * The rounds merged cards (`codes`) and cards still in progress (`open`) lack (T472). Returns { wrote: [{ id, rounds,
 * after, rework, added, filled }], kept: [id], missed: [{ id, why }], moved }. A card's sessions as backfill takes them
 * (byDoneLines). A card gets a `backfill` round for each inbox done leading with its code that has none (hasDone), and
 * for a merged card one at taken.json's `finished.at` when that is later than its last done and not there yet (`merge`
 * when a merge finished it). A card with a rounds file keeps its lines as they are, the new ones put in by `to`
 * (`filled`), so a run cut off part-way, or a file a merge started, is completed by the next. A merged card with no file,
 * no done and no finish gets one round at the sessions' last line, noted; an open card with no done is left alone.
 * `after`: the finish round has tokens the last done's hadn't; `rework`: what it adds, when over REWORK (reworkOf).
 */
export function rounds({ codes, open = [], statsDir, inboxDir, all: given, taken = [], recorded = new Set(), dry = false, now = new Date(), events = [] }) {
  const inbox = readInbox(inboxDir).filter(l => l.kind === "done");
  const { all, moved } = byDoneLines(given, inbox);
  const have = new Set(all.filter(s => s.task && s.taskAt).map(s => s.task));
  const wrote = [], kept = [], missed = [];
  const cannot = (id) => missed.push({ id, why: recorded.has(id) ? "its member's transcripts are gone (the registry recorded a conversation for it)" : "no member session was handed it: the PM's own work, or its transcripts are gone" });
  const isOpen = new Set(open.filter(id => !codes.includes(id)));
  const finOf = (id) => (isOpen.has(id) ? null : (Array.isArray(taken) ? taken : []).find(t => t?.id === id)?.finished ?? null);
  for (const id of [...codes, ...isOpen]) {
    const ends = donesOf(inbox, id), fin = finOf(id), file = roundsOn(statsDir, id);
    const lines = file?.lines ?? [];
    const need = lacks({ lines, ends, fin, now: now.getTime() });
    const fallback = !file && !ends.length && !fin && !isOpen.has(id);
    if (!need.done.length && !need.finish && !fallback) { if (file || !isOpen.has(id)) kept.push(id); continue; }
    if (!have.has(id)) { cannot(id); continue; }
    const add = need.done.map(until => taskStats(id, all, { until, source: "backfill", now, events }));
    if (need.finish) {
      const s = taskStats(id, all, { until: need.finish.at, source: need.finish.by === "merge" ? "merge" : "backfill", now, events });
      if (need.finish.by !== "merge") s.note = `ends at the card's finish (${need.finish.by})`;
      add.push(s);
    }
    if (fallback) add.push({ ...taskStats(id, all, { source: "backfill", now, events }), note: "no done in the inbox and no finish: the window ends at the session's last line" });
    const out = byTo(lines, add);
    if (!dry) {
      if (!file) for (const s of out) appendRound(statsDir, s);
      else {
        const f = roundsFile(statsDir, id);
        let size = Buffer.byteLength(file.raw);
        // the lines already there, as they are, with the new ones put in by `to`
        const text = () => {
          const cur = fs.readFileSync(f, "utf8"); size = Buffer.byteLength(cur);
          const old = cur.split("\n").filter(Boolean).map(t => { let o = null; try { o = JSON.parse(t); } catch {} return { t, to: o?.to ?? "" }; });
          return byTo(old, add.map(a => ({ t: JSON.stringify(a), to: a.to }))).map(x => x.t + "\n").join("");
        };
        if (!rewrite(f, () => size, text)) { missed.push({ id, why: "its rounds file kept changing while the missing rounds were put in: run it again" }); continue; }
      }
    }
    // the finish round over the done round before it
    const last = out.at(-1), finished = fin?.at && ends.length && Date.parse(last.to) >= Date.parse(fin.at) - SAME_DONE_MS && Date.parse(fin.at) > Date.parse(ends.at(-1));
    const { after, rework } = finished && out.length > 1 ? reworkOf(out.at(-2), last) : { after: false, rework: null };
    wrote.push({ id, rounds: out, after, rework, added: add.length, filled: file ? add.length : 0 });
  }
  return { wrote, kept, missed, moved };
}
/** rounds()'s `keep` for teamSessions: the sessions of the cards it will write (lacks), as backfillKeep. */
export function roundsKeep({ codes, open = [], statsDir, inboxDir, taken = [], now = new Date() }) {
  const inbox = readInbox(inboxDir).filter(l => l.kind === "done");
  const isOpen = new Set(open.filter(id => !codes.includes(id)));
  const need = new Set([...codes, ...isOpen].filter(id => {
    const file = roundsOn(statsDir, id), ends = donesOf(inbox, id);
    const fin = isOpen.has(id) ? null : (Array.isArray(taken) ? taken : []).find(t => t?.id === id)?.finished ?? null;
    const n = lacks({ lines: file?.lines ?? [], ends, fin, now: now.getTime() });
    return n.done.length || n.finish || (!file && !ends.length && !fin && !isOpen.has(id));
  }));
  return (s) => !!s.task && need.has(byDoneLines([s], inbox).all[0].task);
}

/** "2h 10m", "35m", "40s". */
export function duration(ms) {
  if (ms < 59_500) return `${Math.round(ms / 1000)}s`;
  const m = Math.round(ms / 60_000);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}
const sum = (t) => t.input + t.output + t.cacheWrite + t.cacheRead;

/**
 * The fast lane's numbers per card (T515 step 8), from the metrics events log and each card's first done:
 * build = its first launch to its first done; done-to-merged = that done to the PR's merge; rounds = 1 + the times it
 * was sent back before the merge (a rebase notice isn't a round). `firstDone`: { code: iso } (the first `source: "done"` line of <ID>.rounds.jsonl).
 * Cards with a launch only, oldest launch first; a number it can't work out is null. Returns
 * [{ code, launched, done, merged, buildMs, doneToMergedMs, rounds }].
 */
export function fastLane(events, firstDone = {}) {
  const by = {};
  const card = (c) => (by[c] ??= { code: c, launched: null, merged: null, backs: 0 });
  for (const e of events) {
    if (e?.kind === "launched") for (const c of e.codes ?? []) { const r = card(c); if (!r.launched) r.launched = e.at; }
    else if (e?.kind === "back" && e.code && !e.notice) { const r = by[e.code]; if (r && !r.merged) r.backs++; }
    else if (e?.kind === "pr" && e.action === "merged") for (const c of e.codes ?? []) { const r = by[c]; if (r && !r.merged) r.merged = e.at; }
  }
  const ms = (a, b) => (a && b && b >= a ? Date.parse(b) - Date.parse(a) : null);
  return Object.values(by).map(r => {
    const done = firstDone[r.code] ?? null;
    return { code: r.code, launched: r.launched, done, merged: r.merged, buildMs: ms(r.launched, done), doneToMergedMs: ms(done, r.merged), rounds: done || r.backs ? r.backs + 1 : null };
  }).sort((a, b) => String(a.launched).localeCompare(String(b.launched)));
}
/** The first done of each card: its rounds file's first `source: "done"` line's end (T515); a card with no rounds file
 *  (a member on agy writes none, T631) falls back to its first `done` line in `inbox` (readInbox's lines) leading with
 *  its code. */
export function firstDones(statsDir, codes, inbox = []) {
  const out = {};
  const dones = inbox.filter(l => l?.kind === "done" && l.at);
  for (const c of codes) {
    let text = null;
    try { text = fs.readFileSync(roundsFile(statsDir, c), "utf8"); } catch {}
    if (text === null) { const at = donesOf(dones, c)[0]; if (at) out[c] = at; continue; }
    for (const l of text.split("\n")) {
      let r = null;
      try { r = l ? JSON.parse(l) : null; } catch {}
      if (r?.source === "done" && r.to) { out[c] = r.to; break; }
    }
  }
  return out;
}
const median = (xs) => { const v = xs.filter(x => x !== null).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
/** "4.1M", "820k". */
export const tokensShort = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const P = await import("./paths.mjs");
  P.needProject();
  const statsDir = P.DATA + "/stats";
  const board = readJson(P.BOARD, { people: [], done: [] });
  const trees = (board.people ?? []).map(p => P.treeAt(p.tree)).filter(Boolean);
  const root = process.env.RINGMASTER_CLAUDE_PROJECTS || os.homedir() + "/.claude/projects";
  const reg = readJson(P.STATE + "/sessions.json", {});
  const all = (o) => teamSessions({ team: P.TEAM, trees, root, registry: reg.members ?? [], history: reg.history ?? {}, ...o });
  if (cmd === "done") {
    // report.sh's done: a card that keeps no stats says so on stdout and exits 3, so report.sh prints it as a failure
    const [name, text] = args;
    const now = board.people?.find(p => String(p.who).split(" ")[0] === name)?.now ?? "";
    const id = leadingId(text) ?? taskIds(text)[0] ?? leadingId(now) ?? taskIds(now)[0];
    if (!id) { console.log("no task ID in the done line or your `now`"); process.exit(3); }
    const s = taskStats(id, all({ task: id }), { until: new Date().toISOString(), events: readEvents(P.DATA) });
    if (!s) { console.log(`no session of yours was handed ${id} (none of your transcripts names its brief)`); process.exit(3); }
    writeJson(`${statsDir}/${id}.json`, s);
    // the round (T472): a failure says so and leaves <ID>.json and the exit as they are
    try { appendRound(statsDir, s); } catch (e) { console.log(`stats: round not kept: ${e.message}`); }
    console.log(`stats: ${id} ${duration(s.wallMs)} (${duration(s.activeMs)} active) · ${tokensShort(sum(s.tokens))} tokens · ${s.cost === null ? "cost unknown" : "$" + s.cost.toFixed(2)}`);
  } else if (cmd === "backfill") {
    const dry = args.includes("--dry"), force = args.includes("--force");
    const codes = mergedCodes({ releases: readJson(P.DATA + "/releases.json", []), done: board.done ?? [] });
    const recorded = new Set(Object.values(reg.history ?? {}).flat().map(h => briefPathId(h?.task)).filter(Boolean));
    const r = backfill({ codes, statsDir, inboxDir: P.INBOX, all: all({ keep: backfillKeep({ codes, statsDir, inboxDir: P.INBOX, force }) }), recorded, force, dry, events: readEvents(P.DATA) });
    console.log(`${codes.length} merged cards. ${dry ? "Would write" : "Wrote"} ${r.wrote.length}${dry ? "" : " to " + P.rel(statsDir)}, ${r.kept.length} already had stats${force ? "" : " (--force writes them again)"}, ${r.missed.length} can't be:`);
    for (const w of r.wrote) console.log(`  ${w.id} (${w.stats.members.join(", ")}): ${duration(w.stats.wallMs)}, ${duration(w.stats.activeMs)} active, ${tokensShort(w.stats.tokens.output)} out, ${tokensShort(w.stats.tokens.fresh)} fresh in, ${w.stats.cost === null ? "cost unknown" : "$" + w.stats.cost.toFixed(2)}${w.stats.note ? " — " + w.stats.note : ""}`);
    for (const m of r.moved) console.log(`  (${m.who}'s session was handed ${m.from}'s brief, but its done lines are ${m.to}'s: counted for ${m.to})`);
    if (r.missed.length) console.log(`Can't (${r.missed.length}):`);
    for (const m of r.missed) console.log(`  ${m.id}: ${m.why}`);
  } else if (cmd === "snap") {
    // the merge's round (T472, core/merge.mjs): appended only, <ID>.json never rewritten
    const [id] = args, opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
    const until = opt("--until") ?? new Date().toISOString(), source = opt("--source") ?? "merge";
    if (!id || !isCode(id) || !Number.isFinite(Date.parse(until))) { console.error("usage: node core/stats.mjs snap <ID> [--source merge] [--until <iso>]"); process.exit(2); }
    // whose sessions as backfill and rounds take them (byDoneLines): the members whose done lines lead with the card
    // are read through, so a session handed a misnamed brief still counts for it
    const dones = readInbox(P.INBOX).filter(l => l.kind === "done");
    const whole = new Set(dones.filter(l => leadingId(l.text) === id).map(l => l.who));
    const s = taskStats(id, byDoneLines(all({ task: id, whole }), dones).all, { until, source, events: readEvents(P.DATA) });
    if (!s) { console.log(`stats: no round for ${id}: no member session was handed it`); return; }
    appendRound(statsDir, s);
    console.log(`stats: ${id} round (${source}) to ${s.to} kept in ${P.rel(roundsFile(statsDir, id))}`);
  } else if (cmd === "rounds") {
    const dry = args.includes("--dry");
    const codes = mergedCodes({ releases: readJson(P.DATA + "/releases.json", []), done: board.done ?? [] });
    const recorded = new Set(Object.values(reg.history ?? {}).flat().map(h => briefPathId(h?.task)).filter(Boolean));
    // in progress (T472 review): taken cards not finished or closed, so a run right after the merge covers them too
    const taken = readJson(P.TAKEN, []);
    const open = (Array.isArray(taken) ? taken : []).filter(t => t?.id && !t.finished && !t.closed && isCode(t.id)).map(t => t.id);
    const r = rounds({ codes, open, statsDir, inboxDir: P.INBOX, all: all({ keep: roundsKeep({ codes, open, statsDir, inboxDir: P.INBOX, taken }) }), taken, recorded, dry, events: readEvents(P.DATA) });
    const n = r.wrote.reduce((k, w) => k + w.added, 0), after = r.wrote.filter(w => w.after), rework = r.wrote.filter(w => w.rework);
    const filled = r.wrote.filter(w => w.filled);
    console.log(`${codes.length} merged cards, ${open.length} in progress. ${dry ? "Would write" : "Wrote"} ${n} rounds for ${r.wrote.length} cards${dry ? "" : " to " + P.rel(statsDir)} (${filled.length} filling in a rounds file), ${r.kept.length} had all their rounds, ${r.missed.length} can't be.`);
    console.log(`Rework after last done: ${rework.length} (over $${REWORK.cost.toFixed(2)} or ${REWORK.activeMs / 60_000} active min)${rework.length ? ": " + rework.map(w => `${w.id} $${w.rework.cost.toFixed(2)} ${duration(w.rework.activeMs)}`).join(", ") : ""}`);
    console.log(`Work after last done: ${after.length} (any tokens)`);
    for (const w of r.wrote) console.log(`  ${w.id}${w.filled ? ` (+${w.filled} put in its file)` : ""}: ${w.rounds.map(s => `${s.source} to ${s.to.slice(0, 16)} ${s.cost === null ? "cost ?" : "$" + s.cost.toFixed(2)}`).join(" · ")}${w.rework ? "  (rework after the last done)" : w.after ? "  (work after the last done)" : ""}${w.rounds.some(s => s.note) ? " — " + w.rounds.find(s => s.note).note : ""}`);
    for (const m of r.moved) console.log(`  (${m.who}'s session was handed ${m.from}'s brief, but its done lines are ${m.to}'s: counted for ${m.to})`);
    if (r.missed.length) console.log(`Can't (${r.missed.length}):`);
    for (const m of r.missed) console.log(`  ${m.id}: ${m.why}`);
  } else if (cmd === "looks") {
    // each answered look with what its card ran on (T467, core/stamps.mjs lookVerdicts)
    const di = args.indexOf("--days"), days = di >= 0 ? Number(args[di + 1]) : 30;
    if (!(days > 0)) { console.error("usage: ringmaster stats looks [--days n] [--json]"); process.exit(2); }
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const events = readEvents(P.DATA);
    const byId = {};
    for (const e of events) if (e?.kind === "answered" && e.code && !(e.code in byId)) byId[e.code] = readJson(`${statsDir}/${e.code}.json`, null);
    const rows = lookVerdicts(events, byId).filter(r => String(r.at) >= since);
    if (args.includes("--json")) { console.log(JSON.stringify(rows, null, 2)); return; }
    if (!rows.length) { console.log(`No looks answered in the last ${days} days.`); return; }
    console.log(`${rows.length} look${rows.length === 1 ? "" : "s"} answered in the last ${days} days:`);
    for (const r of rows) console.log(`  ${String(r.at).slice(0, 10)}  ${r.code}  ${r.id}  ${r.verdict}  ${r.model ?? "model ?"} · ${r.effort ?? "effort ?"}${r.experiment ? `  ${r.experiment}${r.side ? `/${r.side}` : ""}` : r.side ? `  side ${r.side}` : ""}`);
  } else if (cmd === "fast") {
    // per card: build time, done-to-merged, rounds (T515 step 8); `--cards A B …` picks cards, else the last n days
    const di = args.indexOf("--days"), days = di >= 0 ? Number(args[di + 1]) : 7;
    const ci = args.indexOf("--cards"), pick = ci >= 0 ? args.slice(ci + 1).filter(a => !a.startsWith("--")) : null;
    if (!(days > 0) || (pick && !pick.length)) { console.error("usage: ringmaster stats fast [--days n] [--cards ID…] [--json]"); process.exit(2); }
    const events = readEvents(P.DATA);
    const codes = [...new Set(events.filter(e => e?.kind === "launched").flatMap(e => e.codes ?? []))];
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const rows = fastLane(events, firstDones(statsDir, codes, readInbox(P.INBOX))).filter(r => (pick ? pick.includes(r.code) : String(r.launched) >= since));
    if (args.includes("--json")) { console.log(JSON.stringify(rows, null, 2)); return; }
    if (!rows.length) { console.log(pick ? "None of those cards was launched." : `No cards launched in the last ${days} days.`); return; }
    const d = (x) => (x === null ? "?" : duration(x));
    console.log("card     launched          build    done→merged  rounds");
    for (const r of rows) console.log(`${r.code.padEnd(8)} ${String(r.launched).slice(0, 16).replace("T", " ")}  ${d(r.buildMs).padEnd(8)} ${(r.merged ? d(r.doneToMergedMs) : "not merged").padEnd(12)} ${r.rounds ?? "?"}`);
    const m = (k) => median(rows.map(r => r[k]));
    console.log(`median   ${" ".repeat(16)}  ${d(m("buildMs")).padEnd(8)} ${d(m("doneToMergedMs")).padEnd(12)} ${m("rounds") ?? "?"}`);
  } else if (cmd === "replies" || cmd === "cost") {
    await cardCost(cmd, args, { P, statsDir, board, all, root });
  } else { console.error("usage: ringmaster stats backfill [--dry] [--force] | rounds [--dry] | fast [--days n] [--cards ID…] [--json] | looks [--days n] [--json] | replies [--dry] | cost [--card ID] [--days n] [--json]  |  node core/stats.mjs done <name> <text> | snap <ID> [--source merge] [--until <iso>]"); process.exit(2); }
}
/** `stats replies` and `stats cost` (T475, core/card-cost.mjs). */
async function cardCost(cmd, args, { P, statsDir, board, all, root }) {
  const C = await import("./card-cost.mjs");
  const ledgerFile = statsDir + "/replies.jsonl";
  const taken = readJson(P.TAKEN, []), takenList = Array.isArray(taken) ? taken : [];
  const usd = (n) => (n === null || n === undefined ? "?" : "$" + n.toFixed(2));
  const pct = (n) => (n === null || n === undefined ? "?" : Math.round(n * 100) + "%");
  if (cmd === "replies") {
    const dry = args.includes("--dry");
    // the merge's run (core/merge.mjs): only once the PM has built the ledger, and niced, so a merge never starts the
    // first, whole read
    if (args.includes("--after-merge")) { if (!fs.existsSync(ledgerFile)) return; try { os.setPriority(19); } catch {} }
    // the cards a reply may name: taken, briefed, with stats, merged
    let briefs = [], files = [];
    try { briefs = fs.readdirSync(P.TASKS); } catch {}
    try { files = fs.readdirSync(statsDir); } catch {}
    const known = new Set([...takenList.map(t => t?.id), ...briefs.map(f => briefPathId(f)), ...files.map(f => /^([A-Z]{1,4}\d+[a-z]?)\.(?:json|rounds\.jsonl)$/.exec(f)?.[1]),
      ...mergedCodes({ releases: readJson(P.DATA + "/releases.json", []), done: board.done ?? [] })].filter(Boolean));
    const pmDir = transcriptDir(P.PROJECT, root);
    const run = () => {
      const { add, have } = C.newReplies({ ledgerFile, collect: ({ skip }) => {
        const pm = C.pmReplies(pmDir, { known, skip: (f) => skip(f, "pm") });
        const dones = readInbox(P.INBOX).filter(l => l.kind === "done");
        const members = C.memberReplies(byDoneLines(all({ skip: (f, who) => skip(f, `member:${who}`) }), dones).all, { dones });
        return [...pm, ...members];
      } });
      if (!dry) C.appendReplies(ledgerFile, add);
      const t = C.repliesTable(add);
      const mb = (add.reduce((n, r) => n + Buffer.byteLength(JSON.stringify(r)) + 1, 0) / 1e6).toFixed(1);
      console.log(`${dry ? "Would add" : "Added"} ${add.length} replies (${mb} MB) to ${P.rel(ledgerFile)} (${have} there before${dry ? "" : `, ${have + add.length} now`}).`);
      console.log(`  PM: ${t.pmReplies} replies, ${t.subAgentReplies} sub-agent replies, ${usd(t.pmCost)}; by how: ${Object.entries(t.share).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${pct(v)}`).join(", ") || "none"}`);
      console.log(`  PM, no card: ${usd(t.noCard)}; reviewers: ${usd(t.reviewer)}`);
      console.log(`  members: ${t.memberReplies} replies, ${usd(t.memberCost)}`);
    };
    if (dry) return run();
    fs.mkdirSync(statsDir, { recursive: true });
    if (!C.withLock(statsDir + "/replies.lock", run)) console.log("stats replies: already running (stats/replies.lock)");
    return;
  }
  // cost
  const ci = args.indexOf("--card"), card = ci >= 0 ? args[ci + 1] : null;
  const di = args.indexOf("--days"), days = di >= 0 ? Number(args[di + 1]) : 30;
  if (!(days > 0) || (ci >= 0 && !isCode(card))) { console.error("usage: ringmaster stats cost [--card ID] [--days n] [--json]"); process.exit(2); }
  const ledger = C.readLedger(ledgerFile);
  if (!ledger.length) console.error(`(no ledger yet: ${P.rel(ledgerFile)}; ringmaster stats replies builds it)`);
  const linesOf = (id) => {
    const r = roundsOn(statsDir, id)?.lines;
    if (r?.length) return r;
    const s = readJson(`${statsDir}/${id}.json`, null);
    return s ? [s] : [];
  };
  const ids = card ? [card] : takenList.filter(t => t?.id && !t.closed && t.finished?.at && isCode(t.id)).map(t => t.id);
  const cards = ids.map(id => ({ id, finished: takenList.find(t => t?.id === id)?.finished?.at ?? null, lines: linesOf(id) }));
  const rep = C.costReport({ cards, ledger, days });
  if (!card) rep.cards = rep.cards.filter(c => c.finished && Date.parse(c.finished) >= Date.now() - days * 86_400_000);
  if (args.includes("--json")) { console.log(JSON.stringify(rep, null, 2)); return; }
  const part = (x) => `${usd(x.total)} (members ${usd(x.member)}, PM ${usd(x.pm)}, reviewers ${usd(x.reviewer)})`;
  for (const c of rep.cards) {
    console.log(`${c.id}${c.finished ? ` finished ${c.finished.slice(0, 10)}` : ""}: ${part(c)}`);
    console.log(`  before handover ${usd(c.before.total)} · ${c.rounds.map((r, i) => `${i + 1} ${r.source ?? "?"} to ${String(r.to).slice(5, 16)} ${part(r)}`).join(" · ") || "no rounds"} · after ${usd(c.after.total)}`);
  }
  if (card) return;
  const s = (x) => `median ${usd(x.median)}, p90 ${usd(x.p90)}`;
  console.log(`${rep.cards.length} cards finished in the last ${days} days. Per card: total ${s(rep.perCard.total)}; members ${s(rep.perCard.member)}; PM ${s(rep.perCard.pm)} (p90 over ${rep.perCard.total.n} priced${rep.perCard.unknown ? `; ${rep.perCard.unknown} left out, a cost unknown` : ""})`);
  console.log("PM vs members per day:");
  for (const d of rep.perDay) console.log(`  ${d.day}  PM ${usd(d.pm)}  members ${usd(d.member)}`);
  const k = (n) => (n === null ? "?" : tokensShort(n));
  console.log(`Context per reply (main thread): PM median ${k(rep.ctx.pm.median)}, p90 ${k(rep.ctx.pm.p90)} (${rep.ctx.pm.n}); members median ${k(rep.ctx.member.median)}, p90 ${k(rep.ctx.member.p90)} (${rep.ctx.member.n})`);
  console.log(`PM, no card: ${usd(rep.untagged.cost)} (${pct(rep.untagged.share)} of the PM's cost)`);
}
if (isMain(import.meta.url)) main().catch(e => { console.error(`Error: ${e.message}`); process.exit(1); });
