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
//   (<session>/subagents/*.jsonl) count toward their session. The PM's own transcripts are never read: only members'
//   worktrees.
// - Cost: PRICES, per model. A model not in the table leaves the cost unknown (null), never a guess.
//
//   node core/stats.mjs done <name> <text>   report.sh's done: the task named in <text> (or <name>'s `now`), until now
//   ringmaster stats backfill [--dry] [--force]  stats for merged cards (releases.json items, the board's done lines)
//                                                that have none; --force writes them all again
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";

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
export const taskIds = (text) => [...String(text).matchAll(ID)].map(m => m[1]).filter(id => !notTask(id));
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
function eachLine(file, each) {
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
 *  reply its uuid and message.id, .model and .usage. A user line's text is read for the handover as it streams by,
 *  never kept. */
const slim = (l) => {
  const o = { type: l.type, timestamp: l.timestamp, isSidechain: l.isSidechain };
  if (l.type === "assistant") { o.uuid = l.uuid; const m = l.message; if (m) o.message = { id: m.id, model: m.model, usage: m.usage }; }
  return o;
};
const userText = (l) => {
  const c = l?.message?.content;
  return typeof c === "string" ? c : Array.isArray(c) ? c.filter(b => b?.type === "text").map(b => b.text).join("\n") : "";
};

/** A message that hands a member its task: the PM's cross-session message, or `ringmaster team`'s opening prompt
 *  ("You are ringmaster-eng1 (eng1 on the board) on the … team … Read …/tasks/T177-….md"), how every task has been
 *  handed since 2026-11-23 (T41's launch). Reading only the first made every task since then keep no stats. */
const HANDOVER = /<cross-session-message|Another Claude session sent a message|^You are \S+ \(\S+ on the board\) on the /;

/**
 * The sessions in a transcript folder: { file, id, lines, handed, task, taskAt }. `handed`: a handover was found (its
 * brief may still be no card's, a review's "T177R-…"). `task` is the ID in the first message that
 * hands a task over (HANDOVER), `taskAt` that message's time; both null when there is none. Sub-agents' lines join their
 * session's. Read a line at a time; `lean` keeps only the fields stats reads (slim), and `task` stops reading a session
 * at a handover that names another card, its lines left empty.
 */
export function sessions(dir, { lean = false, task: want = null } = {}) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")); } catch { return []; }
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
 * A task's stats from the sessions given (each { who, task, taskAt, lines }), until `until`; null when no session has
 * the task.
 */
export function taskStats(id, all, { until, source = "done", now = new Date() } = {}) {
  const mine = all.filter(s => s.task === id && s.taskAt);
  if (!mine.length) return null;
  const from = mine.map(s => s.taskAt).sort()[0];
  const to = until ?? mine.flatMap(s => s.lines.map(l => l.timestamp).filter(Boolean)).sort().at(-1);
  const m = measure(mine.flatMap(s => s.lines), { from, to });
  return { v: 1, id, members: [...new Set(mine.map(s => s.who))], sessions: mine.length, from, to: new Date(to).toISOString(), ...m, pricesAt: PRICES_AT, source, at: now.toISOString() };
}

/** A brief path's task ID ("private/tasks/T177-metrics-stats.md" → "T177"), or null. */
const briefPathId = (t) => /(?:^|\/)([A-Z]{1,4}\d+[a-z]?)-[^/]*\.md$/.exec(String(t ?? ""))?.[1] ?? null;

/**
 * Every member session the project's transcripts hold: its team folder's worktrees and the board's trees. A session
 * with no handover in its transcript (an opening prompt replaced with PROMPT=) takes its task from the registry
 * (core/sessions.mjs): the conversation recorded for it in `history`, else, for a session with no handover at all, the
 * live member whose worktree it's in, opened before the session's first line.
 *
 * Only what stats reads is kept, a session at a time (T430): `task` (report.sh's done) keeps that task's sessions'
 * lines and stops reading a session at a handover naming another; `keep(session)` (the backfill's) says whose lines to
 * keep once a session is read. A session not kept is still listed, with its task and no lines; one read through also
 * keeps its `span` (first and last times), one `task` cut off at its handover has none.
 */
export function teamSessions({ team, trees = [], root = os.homedir() + "/.claude/projects", registry = [], history = {}, task = null, keep = null }) {
  const dirs = new Map(); // transcript folder -> who
  const prefix = team ? transcriptDir(team, root) + "-" : null;
  let names = [];
  try { names = fs.readdirSync(root); } catch {}
  if (prefix) for (const n of names) if (`${root}/${n}`.startsWith(prefix)) dirs.set(`${root}/${n}`, `${root}/${n}`.slice(prefix.length));
  for (const t of trees) dirs.set(transcriptDir(t, root), path.basename(t));
  const recorded = new Map(Object.values(history).flat().filter(h => h?.session).map(h => [h.session, h.task]));
  const out = [];
  for (const [dir, who] of dirs) for (const s of sessions(dir, { lean: true, task })) {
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
    if ((task && one.task !== task) || (keep && !keep(one))) {
      // its first and last times stay, so the backfill still sees whose done lines fall inside it (byDoneLines)
      const ts = one.lines.map(l => l.timestamp).filter(Boolean).sort();
      if (ts.length) one.span = [ts[0], ts.at(-1)];
      one.lines = [];
    }
    out.push(one);
  }
  return out;
}

const readInbox = (dir) => {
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
export function backfill({ codes, statsDir, inboxDir, all: given, recorded = new Set(), force = false, dry = false, now = new Date() }) {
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
    const stats = taskStats(id, all, { until: ends.at(-1), source: "backfill", now });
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

/** "2h 10m", "35m", "40s". */
export function duration(ms) {
  if (ms < 59_500) return `${Math.round(ms / 1000)}s`;
  const m = Math.round(ms / 60_000);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}
const sum = (t) => t.input + t.output + t.cacheWrite + t.cacheRead;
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
    const s = taskStats(id, all({ task: id }), { until: new Date().toISOString() });
    if (!s) { console.log(`no session of yours was handed ${id} (none of your transcripts names its brief)`); process.exit(3); }
    writeJson(`${statsDir}/${id}.json`, s);
    console.log(`stats: ${id} ${duration(s.wallMs)} (${duration(s.activeMs)} active) · ${tokensShort(sum(s.tokens))} tokens · ${s.cost === null ? "cost unknown" : "$" + s.cost.toFixed(2)}`);
  } else if (cmd === "backfill") {
    const dry = args.includes("--dry"), force = args.includes("--force");
    const codes = mergedCodes({ releases: readJson(P.DATA + "/releases.json", []), done: board.done ?? [] });
    const recorded = new Set(Object.values(reg.history ?? {}).flat().map(h => briefPathId(h?.task)).filter(Boolean));
    const r = backfill({ codes, statsDir, inboxDir: P.INBOX, all: all({ keep: backfillKeep({ codes, statsDir, inboxDir: P.INBOX, force }) }), recorded, force, dry });
    console.log(`${codes.length} merged cards. ${dry ? "Would write" : "Wrote"} ${r.wrote.length}${dry ? "" : " to " + P.rel(statsDir)}, ${r.kept.length} already had stats${force ? "" : " (--force writes them again)"}, ${r.missed.length} can't be:`);
    for (const w of r.wrote) console.log(`  ${w.id} (${w.stats.members.join(", ")}): ${duration(w.stats.wallMs)}, ${duration(w.stats.activeMs)} active, ${tokensShort(w.stats.tokens.output)} out, ${tokensShort(w.stats.tokens.fresh)} fresh in, ${w.stats.cost === null ? "cost unknown" : "$" + w.stats.cost.toFixed(2)}${w.stats.note ? " — " + w.stats.note : ""}`);
    for (const m of r.moved) console.log(`  (${m.who}'s session was handed ${m.from}'s brief, but its done lines are ${m.to}'s: counted for ${m.to})`);
    if (r.missed.length) console.log(`Can't (${r.missed.length}):`);
    for (const m of r.missed) console.log(`  ${m.id}: ${m.why}`);
  } else { console.error("usage: ringmaster stats backfill [--dry] [--force]  |  node core/stats.mjs done <name> <text>"); process.exit(2); }
}
if (isMain(import.meta.url)) main().catch(e => { console.error(`Error: ${e.message}`); process.exit(1); });
