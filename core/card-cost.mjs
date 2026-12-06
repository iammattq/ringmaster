// T475: each card's full cost, the PM's and its reviewers' replies with the members', from a ledger of replies:
// <data>/stats/replies.jsonl, one Reply a line (core/types.d.ts): { at, session, id, who, role, card, how, model, cost,
// ctx, side? }. Transcripts expire (30 days assumed), so the ledger is what keeps the PM's cost per card; per card, per
// round, per day and the medians are worked out from it (`stats cost`). `stats replies` appends what it lacks, from the
// PM's transcript folder (the project's) and the members' (teamSessions); a merge runs it detached (core/merge.mjs).
//
// - A reply: one assistant message.id, its last line's usage (Claude Code writes a line per content block). `cost` as
//   stats.mjs prices it (null for a model not priced); `ctx` the prompt it read: input + cache read + cache write. `side`:
//   a sub-agent's reply, counted in cost, never in context per reply.
// - A PM main-thread reply's card (D-T475attr), `how` saying which rule gave it:
//   1. `command`: its own tool calls name one card: the first card after a card verb in a Bash command (`ringmaster ask`,
//      `reply`, `merge`, `team`, … `next take`) or in an Agent call's description. Two or more: no card (`many`).
//   2. `carried`: else the card of the PM's previous reply in the same turn.
//   3. `woke`: else the card of the prompt that woke the turn: a member's message leading with a card, "The designer
//      answered D-T…", a sub-agent's hand-back (its card), any other prompt naming exactly one card (a check-in naming a
//      branch, the designer's words).
//   4. `none`: else no card.
//   A sub-agent's reply: the first card in its meta's description (`agent`), else the card of the reply that launched it
//   (`parent`, by toolUseId); role `reviewer` for agentType "reviewer", else `agent`. A member's reply: its session's
//   card as `rounds` takes it (teamSessions + byDoneLines; `session`).
// - A card: T475, a decision or look id naming one (D-T475attr, L-T495), a branch (t475-full-cost); with `known` given
//   (taken.json, the briefs, the stats files), only those.
//
//   ringmaster stats replies [--dry]   the replies the ledger lacks, appended; --dry counts them, writes nothing
//   ringmaster stats cost [--card ID] [--days n] [--json]   per card member, PM, reviewer, total and each round's price
import fs from "node:fs";
import os from "node:os";
import { PRICES, eachLine, replyCost, userText } from "./stats.mjs";
import { median, percentile } from "./board/month.mjs";
import { localDate } from "./board/usage-collect.mjs";

const round6 = (n) => Math.round(n * 1e6) / 1e6;
const notCard = (id) => /^(D|F|Q)\d+$/.test(id) || /^V\d+$/.test(id);
/** A decision or look id naming a card (D-T475attr, L-T495), a card ID, a branch (t475-full-cost). */
const CARD = /\b(?:[DL]-([A-Z]{1,4}\d+)|([A-Z]{1,4}\d+[a-z]?)\b|([a-z]{1,4}\d+[a-z]?)-[a-z])/g;
/** The cards a text names, in order, each once; only `known` ones when given. */
export function cardsIn(text, known = null) {
  const out = [];
  for (const m of String(text ?? "").matchAll(CARD)) {
    const id = m[1] ?? m[2] ?? m[3].replace(/^[a-z]+/, (x) => x.toUpperCase()); // t7a-work: T7a
    if (notCard(id) || (known && !known.has(id)) || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}

/** The verbs whose first card is the card a command works on (D-T475attr rule 1). */
const VERB = /\bringmaster\s+(?:next\s+)?(?:looks\s+add|ask|reply|answer|pr\s+open|pr\s+review|team|merge|done|new-task|show|withdraw|take|hold|unhold|close|add)\b([^\n;&|]*)/g;
/** The cards a Bash command works on: the first card after each card verb. */
export function commandCards(command, known = null) {
  const out = [];
  for (const m of String(command ?? "").matchAll(VERB)) { const c = cardsIn(m[1], known)[0]; if (c && !out.includes(c)) out.push(c); }
  return out;
}

/** What the prompt that woke a turn says of its card: { card } or { agent: id } (a sub-agent's hand-back), or null. */
export function wokeBy(text, known = null) {
  const t = String(text ?? "");
  const agent = /<agent-message from="([^"]+)"/.exec(t)?.[1];
  if (agent) return { agent };
  const cross = /<cross-session-message[^>]*>\s*([\s\S]*)/.exec(t);
  if (cross) {
    // a member's line leads with its card: "bed7932f t449-sticky: …", "T449: …", "T449 round 2 …"
    const lead = cross[1].replace(/^[0-9a-f]{7,40}\s+/, "").split(/[:\n]/)[0].trim().split(/\s+/)[0];
    const c = cardsIn(lead, known)[0];
    return c ? { card: c } : null;
  }
  const answered = /^The designer \w+(?: on)? (\S+)/.exec(t.trimStart());
  if (answered) { const c = cardsIn(answered[1], known)[0]; return c ? { card: c } : null; }
  const all = cardsIn(t, known);
  return all.length === 1 ? { card: all[0] } : null;
}

const usageCtx = (u) => (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0);
const priced = (model, u, prices) => { const c = u ? replyCost(model, u, prices) : null; return c === null ? null : round6(c); };
/** A transcript line worth parsing: an assistant's or a user's. The rest (attachments, request blobs) never are. */
const wanted = (text) => text.includes('"type":"assistant"') || text.includes('"type":"user"');
const parse = (text) => { try { const l = JSON.parse(text); return l && typeof l === "object" ? l : null; } catch { return null; } };

/** A file's replies, each message.id once in order of its first line: { id, at, model, usage, tools: [{ id, card[] }] }.
 *  `onUser(l)` sees each user line (not a tool result) as it streams by. */
function readReplies(file, { known, onUser = null, turnOf = () => 0 }) {
  const out = new Map();
  eachLine(file, (text) => {
    if (!wanted(text)) return;
    const l = parse(text);
    if (!l) return;
    if (l.type === "user") {
      const c = l.message?.content;
      if (onUser && !(Array.isArray(c) && c.some(b => b?.type === "tool_result"))) onUser(l);
      return;
    }
    const m = l.message;
    if (l.type !== "assistant" || !m?.id || !m.model || m.model === "<synthetic>") return;
    let r = out.get(m.id);
    if (!r) out.set(m.id, (r = { id: m.id, at: l.timestamp ?? null, model: m.model, usage: null, side: !!l.isSidechain, turn: turnOf(), tools: [] }));
    if (m.usage) r.usage = m.usage;
    r.last = l.timestamp ?? r.last;
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b?.type !== "tool_use") continue;
      const cards = b.name === "Bash" ? commandCards(b.input?.command, known) : b.name === "Agent" || b.name === "Task" ? cardsIn(b.input?.description, known).slice(0, 1) : [];
      r.tools.push({ id: b.id, cards });
    }
  });
  return [...out.values()];
}

/**
 * The replies in a PM transcript folder (its main threads and their sub-agents), each tagged with its card and `how`
 * (D-T475attr). `skip(file)` true leaves a file unread. Read a line at a time, never whole.
 * @returns {import("./types").Reply[]}
 */
export function pmReplies(dir, { known = null, skip = () => false, prices = PRICES } = {}) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")).sort(); } catch { return []; }
  const out = [];
  for (const f of files) {
    const sid = f.slice(0, -6), sub = `${dir}/${sid}/subagents`;
    /** The session's sub-agents: { aid, file, meta, desc } */
    const agents = new Map();
    try {
      for (const s of fs.readdirSync(sub)) {
        if (!s.endsWith(".jsonl")) continue;
        const aid = s.slice(0, -6);
        let meta = {};
        try { meta = JSON.parse(fs.readFileSync(`${sub}/${aid}.meta.json`, "utf8")) ?? {}; } catch {}
        agents.set(aid.replace(/^agent-/, ""), { aid, file: `${sub}/${s}`, meta, desc: cardsIn(meta.description, known)[0] ?? null });
      }
    } catch {}
    /** tool_use id -> the card of the reply that made it */
    const toolCard = new Map();
    const agentCard = (a, seen = new Set()) => {
      if (!a) return null;
      if (a.desc) return { card: a.desc, how: "agent" };
      if (seen.has(a.aid)) return null;
      seen.add(a.aid);
      const c = toolCard.get(a.meta.toolUseId);
      return c ? { card: c, how: "parent" } : null;
    };
    // the main thread
    if (!skip(`${dir}/${f}`)) {
      const turns = []; let prompt;
      const replies = readReplies(`${dir}/${f}`, {
        known, turnOf: () => turns.length - 1,
        onUser: (l) => {
          if (l.isSidechain) return;
          const t = userText(l);
          if (!t) return;
          // one turn per prompt: an image note or a compaction summary under the same promptId is the same turn
          if (l.promptId ? l.promptId === prompt : /^\[Image/.test(t)) return;
          prompt = l.promptId;
          turns.push(wokeBy(t, known));
        },
      });
      let prev = null;
      for (const r of replies) {
        const cmd = [...new Set(r.tools.flatMap(x => x.cards))];
        let card = null, how;
        if (cmd.length === 1) { card = cmd[0]; how = "command"; }
        else if (cmd.length > 1) how = "many";
        else if (prev && prev.turn === r.turn && prev.card) { card = prev.card; how = "carried"; }
        else {
          const w = turns[r.turn];
          const c = w?.card ?? (w?.agent ? agentCard(agents.get(w.agent))?.card : null);
          if (c) { card = c; how = "woke"; } else how = "none";
        }
        for (const x of r.tools) if (card) toolCard.set(x.id, card);
        prev = { turn: r.turn, card };
        if (r.side) { out.push(entry(r, { session: sid, who: "pm", role: "agent", card, how, side: true }, prices)); continue; }
        out.push(entry(r, { session: sid, who: "pm", role: "pm", card, how }, prices));
      }
    }
    // the sub-agents: read first, then tagged, so one launched by another sub-agent finds its parent's card
    const read = [];
    for (const a of agents.values()) {
      if (skip(a.file)) continue;
      read.push({ a, replies: readReplies(a.file, { known }) });
    }
    for (let pass = 0; pass < 3; pass++) for (const x of read) {
      if (x.tag) continue;
      const t = agentCard(x.a);
      if (!t && pass < 2) continue;
      x.tag = t ?? { card: null, how: "none" };
      if (x.tag.card) for (const r of x.replies) for (const u of r.tools) toolCard.set(u.id, x.tag.card);
    }
    for (const x of read) {
      const role = x.a.meta.agentType === "reviewer" ? "reviewer" : "agent";
      for (const r of x.replies) out.push(entry(r, { session: `${sid}/${x.a.aid}`, who: x.a.meta.agentType ?? "agent", role, ...x.tag, side: true }, prices));
    }
  }
  return out;
}

/** A ledger line from a reply. */
function entry(r, o, prices) {
  const e = { at: r.at, session: o.session, id: r.id, who: o.who, role: o.role, card: o.card ?? null, how: o.how, model: r.model, cost: priced(r.model, r.usage, prices), ctx: usageCtx(r.usage) };
  if (o.side) e.side = true;
  // its last line's time, for the settle (newReplies), never written to the ledger
  Object.defineProperty(e, "last", { value: r.last ?? r.at, enumerable: false });
  return e;
}

/**
 * The members' replies: one entry per reply of the sessions given (teamSessions' lean lines, their tasks as rounds takes
 * them: byDoneLines), card = the session's task (`session`), `side` for a sub-agent's. With `dones` (the inbox's done
 * lines), a tasked session none of its member's done lines falls inside is left out until one does: byDoneLines may
 * still move its card (a misnamed brief), and a ledgered line is never rewritten.
 * @returns {import("./types").Reply[]}
 */
export function memberReplies(all, { prices = PRICES, dones = null } = {}) {
  const out = [];
  for (const s of all) {
    if (dones && s.task) {
      const ts = s.span ?? (s.lines ?? []).map(l => l.timestamp).filter(Boolean).sort();
      if (!ts.length || !dones.some(d => d.who === s.who && d.at >= ts[0] && d.at <= ts.at(-1))) continue;
    }
    const by = new Map();
    for (const l of s.lines ?? []) {
      const m = l.message;
      if (l.type !== "assistant" || !m?.id || !m.model || m.model === "<synthetic>") continue;
      let r = by.get(m.id);
      if (!r) by.set(m.id, (r = { id: m.id, at: l.timestamp ?? null, model: m.model, usage: null, side: !!l.isSidechain }));
      if (m.usage) r.usage = m.usage;
      r.last = l.timestamp ?? r.last;
    }
    for (const r of by.values()) out.push(entry(r, { session: s.id, who: s.who, role: "member", card: s.task ?? null, how: "session", side: r.side }, prices));
  }
  return out;
}

/** When a session was last written: its file, its sub-agents' folder or any file in it (a sub-agent's transcript grows
 *  without touching the folder), the latest. */
export function lastWritten(file) {
  const sub = file.replace(/\.jsonl$/, "") + "/subagents";
  let kids = [];
  try { kids = fs.readdirSync(sub).map(f => `${sub}/${f}`); } catch {}
  let t = 0;
  for (const f of [file, sub, ...kids]) try { t = Math.max(t, fs.statSync(f).mtimeMs); } catch {}
  return t;
}
/** A session last written this long before the ledger's newest reply from its folder is skipped. */
export const SKIP_OLDER_MS = 86_400_000;
/** A reply this recent may still be streaming its usage: left for the next run. */
export const SETTLE_MS = 2 * 60_000;
/** A lock older than this is a run that died: taken over. */
export const LOCK_STALE_MS = 30 * 60_000;

/** The ledger's lines, read a line at a time. */
export function readLedger(file) {
  const out = [];
  eachLine(file, (t) => { const l = parse(t); if (l && l.id) out.push(l); });
  return out;
}
/** A reply's key: its message.id alone, as usage-collect.mjs's (T475 review): a resumed or forked session copies earlier
 *  messages, ids and all, into its own transcript. */
const keyOf = (r) => r.id;
/** The folder group a reply came from, for the skip: the PM's folder or a member's. */
const groupOf = (r) => (r.role === "member" ? `member:${r.who}` : "pm");

/**
 * Takes the lock (O_EXCL), runs `fn`, lets it go. A lock older than LOCK_STALE_MS is taken over. Returns false, `fn` not
 * run, when another run holds it.
 */
export function withLock(file, fn, now = Date.now()) {
  const take = () => { const fd = fs.openSync(file, "wx"); fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date(now).toISOString() })); fs.closeSync(fd); };
  try { take(); } catch (e) {
    if (e.code !== "EEXIST") throw e;
    let age = 0;
    try { age = now - fs.statSync(file).mtimeMs; } catch {}
    if (age < LOCK_STALE_MS) return false;
    fs.rmSync(file, { force: true });
    try { take(); } catch { return false; }
  }
  try { fn(); } finally { fs.rmSync(file, { force: true }); }
  return true;
}

/**
 * The replies the ledger lacks (key: message.id): `collect({ skip })` gives every reply it reads, `skip(file, group)`
 * says whether a file is too old to hold a new one. Returns { add, have, ledger }.
 */
export function newReplies({ ledgerFile, collect, now = Date.now() }) {
  const ledger = readLedger(ledgerFile);
  const keys = new Set(ledger.map(keyOf)), newest = new Map();
  for (const r of ledger) { const g = groupOf(r), t = Date.parse(r.at ?? ""); if (t > (newest.get(g) ?? 0)) newest.set(g, t); }
  const skip = (file, group) => { const n = newest.get(group); return n !== undefined && lastWritten(file) < n - SKIP_OLDER_MS; };
  const add = [], seen = new Set();
  for (const r of collect({ skip })) {
    const k = keyOf(r);
    // settled: its last line is SETTLE_MS old, so a reply still writing blocks is never ledgered partial
    if (keys.has(k) || seen.has(k) || !(Date.parse(r.last ?? r.at ?? "") <= now - SETTLE_MS)) continue;
    seen.add(k); add.push(r);
  }
  add.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return { add, have: ledger.length, ledger };
}

/** Appends replies to the ledger, a few thousand lines a write. */
export function appendReplies(file, replies) {
  fs.mkdirSync(file.replace(/\/[^/]+$/, ""), { recursive: true });
  for (let i = 0; i < replies.length; i += 2000) fs.appendFileSync(file, replies.slice(i, i + 2000).map(r => JSON.stringify(r) + "\n").join(""));
}

/** The known costs' sum (the replies table, the untagged share). */
const sumOf = (rs) => round6(rs.reduce((a, r) => a + (r.cost ?? 0), 0));
/** The sum, or null when any cost is unknown: a total never passes an unknown off as $0. */
const sumKnown = (rs) => (rs.some(r => r.cost === null || r.cost === undefined) ? null : sumOf(rs));
const pmSide = (r) => r.role === "pm" || r.role === "agent";
const plus = (...xs) => (xs.some(x => x === null) ? null : round6(xs.reduce((a, x) => a + x, 0)));

/**
 * A card's price per round (T475 step 4): `lines` its rounds file's lines (oldest first, each from the first handover),
 * `replies` its ledger replies. Round i: the members' cost (this line's less the one before; null when either is unknown)
 * and the PM's (its own and its sub-agents') and the reviewers' replies in (previous to, this to]. `before`: PM work up
 * to the first handover (round 0); `after`: after the last line. The parts sum to `total`.
 */
export function roundCosts(lines, replies) {
  const theirs = replies.filter(r => r.role !== "member");
  const t = (r) => Date.parse(r.at ?? "");
  const part = (rs) => { const pm = sumKnown(rs.filter(pmSide)), reviewer = sumKnown(rs.filter(r => r.role === "reviewer")); return { pm, reviewer }; };
  const first = lines.length ? Date.parse(lines[0].from ?? lines[0].to) : Infinity;
  const before = part(theirs.filter(r => t(r) <= first));
  const rounds = [];
  let prevTo = first, prevCost = 0;
  for (const l of lines) {
    const to = Date.parse(l.to);
    const member = l.cost === null || l.cost === undefined || prevCost === null ? null : round6(l.cost - prevCost);
    const p = part(theirs.filter(r => t(r) > prevTo && t(r) <= to));
    rounds.push({ source: l.source ?? null, to: l.to, member, ...p, total: plus(member, p.pm, p.reviewer) });
    prevTo = Math.max(prevTo, to); prevCost = l.cost ?? null;
  }
  const after = part(theirs.filter(r => t(r) > prevTo));
  const member = lines.length ? (lines.at(-1).cost ?? null) : 0;
  const pm = plus(before.pm, after.pm, ...rounds.map(r => r.pm)), reviewer = plus(before.reviewer, after.reviewer, ...rounds.map(r => r.reviewer));
  for (const x of [before, after]) x.total = plus(x.pm, x.reviewer);
  return { rounds, before, after, member, pm, reviewer, total: plus(member, pm, reviewer) };
}

const stat = (xs) => { const v = xs.filter(x => typeof x === "number"); return { n: v.length, median: v.length ? round6(median(v)) : null, p90: v.length ? round6(percentile(v, 90)) : null }; };

/**
 * `stats cost`'s numbers (T475 step 5), pure: `cards` [{ id, finished, lines }] (finished: ISO or null), `ledger` the
 * ledger's replies, the window `days` ending `now`. { cards: [{ id, finished, ...roundCosts }], perCard: { total, member,
 * pm } (median, p90, n: the window's finished cards with every cost known; `unknown`: those left out), perDay: [{ day, pm, member }], ctx: { pm, member } (main-thread
 * replies in the window: median, p90), untagged: { cost, share } (the PM's replies in the window with no card) }.
 */
export function costReport({ cards, ledger, days = 30, now = Date.now() }) {
  const since = now - days * 86_400_000;
  const by = new Map();
  for (const r of ledger) if (r.card) (by.get(r.card) ?? by.set(r.card, []).get(r.card)).push(r);
  const out = cards.map(c => ({ id: c.id, finished: c.finished ?? null, ...roundCosts(c.lines ?? [], by.get(c.id) ?? []) }));
  const done = out.filter(c => c.finished && Date.parse(c.finished) >= since && Date.parse(c.finished) <= now);
  const inWindow = ledger.filter(r => { const t = Date.parse(r.at ?? ""); return t >= since && t <= now; });
  const days_ = new Map();
  for (const r of inWindow) {
    const d = localDate(Date.parse(r.at)), x = days_.get(d) ?? days_.set(d, { day: d, pm: [], member: [] }).get(d);
    (r.role === "member" ? x.member : x.pm).push(r);
  }
  const perDay = [...days_.values()].sort((a, b) => a.day.localeCompare(b.day)).map(x => ({ day: x.day, pm: sumKnown(x.pm), member: sumKnown(x.member) }));
  const priced = done.filter(c => c.total !== null);
  const pmAll = inWindow.filter(r => r.role !== "member"), untagged = sumOf(pmAll.filter(r => !r.card)), pmTotal = sumOf(pmAll);
  return {
    cards: out,
    perCard: { total: stat(priced.map(c => c.total)), member: stat(priced.map(c => c.member)), pm: stat(priced.map(c => c.pm)), unknown: done.length - priced.length },
    perDay,
    ctx: { pm: stat(inWindow.filter(r => r.role === "pm" && !r.side).map(r => r.ctx)), member: stat(inWindow.filter(r => r.role === "member" && !r.side).map(r => r.ctx)) },
    untagged: { cost: untagged, share: pmTotal ? round6(untagged / pmTotal) : null },
  };
}

/** Counts for `stats replies`' table: PM replies and $, the share of the PM's $ by `how`, "PM, no card" $, reviewer $,
 *  member replies. */
export function repliesTable(replies) {
  const pm = replies.filter(r => r.role !== "member"), pmCost = sumOf(pm);
  const how = {};
  for (const r of pm) how[r.how] = (how[r.how] ?? 0) + (r.cost ?? 0);
  const share = {};
  for (const [k, v] of Object.entries(how)) share[k] = pmCost ? round6(v / pmCost) : null;
  return {
    pmReplies: pm.filter(r => r.role === "pm").length, pmCost, subAgentReplies: pm.filter(r => r.role !== "pm").length,
    share, noCard: sumOf(pm.filter(r => !r.card)), reviewer: sumOf(pm.filter(r => r.role === "reviewer")),
    memberReplies: replies.filter(r => r.role === "member").length, memberCost: sumOf(replies.filter(r => r.role === "member")),
  };
}

export const homeProjects = () => process.env.RINGMASTER_CLAUDE_PROJECTS || os.homedir() + "/.claude/projects";
