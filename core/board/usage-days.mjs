// T468: daily rows for the Month screen (T471). Each board scan brings one file per local date up to date,
// <usage-days>/<YYYY-MM-DD>.json = { v: 1, rows }, one row per agent session, per day and per model:
//   { day, agent, session, project, member, card, model, tokens: { input, output, cacheRead, cacheWrite5m, cacheWrite1h },
//     cost, pricesAt, slots, replies, ctx }
// Rows hold building blocks, not finished numbers: `slots` are the local 10-minute slots (0–143) the session replied in,
// `ctx` counts replies by the lower edge of their context size (CTX_EDGES), so a later screen can group old days any
// new way after the logs themselves have expired. `cost` is replyCost's sum (core/stats.mjs), null when any reply is
// unpriced (every Codex and Gemini reply, for now).
//
// Where they come from:
// - Claude Code: <claude dir>/projects/<folder>/<session>.jsonl, each reply once on its first message.id (its later
//   lines repeat the usage), sub-agents' <session>/subagents/*.jsonl joining their session. The owner is the folder: the
//   project's root is its PM, `<root>-team/<name>` its member; the card is the first handover message's (HANDOVER), else
//   the registry's brief recorded for the session.
// - Codex: <codex home>/{sessions,archived_sessions}/**/*.jsonl, each token_count's last_token_usage, the session and
//   cwd from session_meta, the model from the latest turn_context. The owner is the cwd: a project or team worktree, a
//   member's /tmp/ringmaster/<project>/<member>/ scratch, or a Claude session's scratchpad
//   (/tmp/claude-<uid>/<tree>/<claude session>/…), which takes that Claude session's project, member and card.
// - Gemini (agy): brain/<conversation>/…/transcript_full.jsonl, each PLANNER_RESPONSE; member and card from the
//   registry's history entry for the conversation.
//
// Files are read incrementally: cursor.json keeps, per file, how far it was read, whose it is and what it added, by day
// and model (`counts`). A file that only grew is read on from its offset; one that shrank has its counts dropped and is
// read again from 0. A row is the sum of its session's files' counts, recomputed only for the days and models a scan
// changed, and a day file is written only when a row in it changes. Files untouched for 30 days aren't read unless the
// cursor knows them (the first run reads only the last 30 days).
import fs from "node:fs";
import path from "node:path";
import { memberLimits } from "../transcript.mjs";
import { ownerOf } from "../load.mjs";
import { CLAUDE_TMP, TMP, stateFor, wellNamed } from "../paths.mjs";
import { readJson, stateFile, writeState, writeStateText } from "../queue-lib.mjs";
import { HANDOVER, PRICES_AT, briefId, briefPathId, replyCost, transcriptDir, userText } from "../stats.mjs";
import { agyBrain, claudeDir, codexEvent, timeOf, codexRoots, jsonlFiles, localDate, machine, readLines, usageDaysDir } from "./usage-collect.mjs";

export const V = 1;
/** Context-size buckets: a reply counts under the largest edge at or below its context. */
export const CTX_EDGES = [0, 10_000, 20_000, 40_000, 60_000, 80_000, 100_000, 150_000, memberLimits().askAt, 200_000, 300_000, 500_000, 1_000_000];
export const MAX_AGE_DAYS = 30;
const DAY_MS = 86_400_000;
/** Reply ids the cursor keeps per file, so a reply whose lines span two scans counts once. */
export const RECENT = 64;

/** The bucket (its lower edge) a context size falls in. */
export function ctxBucket(tokens) {
  let b = 0;
  for (const e of CTX_EDGES) if (tokens >= e) b = e;
  return b;
}
/** A time's local 10-minute slot of its day, 0–143. */
export const slotOf = (ms) => { const d = new Date(ms); return d.getHours() * 6 + Math.floor(d.getMinutes() / 10); };

const n = (v) => { const x = Math.round(Number(v) || 0); return Number.isFinite(x) ? Math.max(0, x) : 0; };
const zeroTokens = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 });
const emptyCount = () => ({ tokens: zeroTokens(), cost: 0, slots: [], replies: 0, ctx: {} });
const dashed = (tree) => path.basename(transcriptDir(tree, ""));
const round = (x) => Math.round(x * 1e6) / 1e6;

// ---------------------------------------------------------------- one line → one reply

/** A Claude transcript line's reply: { id, ms, model, tokens, cost, ctx }, or null. */
export function claudeReply(line, fallbackMs) {
  if (!line.includes('"usage":')) return null;
  let e; try { e = JSON.parse(line); } catch { return null; }
  const msg = e?.message && typeof e.message === "object" ? e.message : null;
  if (!msg || (e.type !== "assistant" && msg.role !== "assistant")) return null;
  const u = msg.usage;
  if (!u || typeof u !== "object" || !msg.model || msg.model === "<synthetic>") return null;
  const write = n(u.cache_creation_input_tokens), w1h = n(u.cache_creation?.ephemeral_1h_input_tokens);
  const w5m = u.cache_creation ? n(u.cache_creation.ephemeral_5m_input_tokens) : write; // no breakdown: 5-minute, as replyCost
  const tokens = { input: n(u.input_tokens), output: n(u.output_tokens), cacheRead: n(u.cache_read_input_tokens), cacheWrite5m: w5m, cacheWrite1h: w1h };
  if (tokens.input + tokens.output + tokens.cacheRead + write <= 0) return null;
  return {
    id: String(msg.id ?? e.uuid ?? e.requestId ?? ""), ms: timeOf(e.timestamp, fallbackMs), model: String(msg.model), tokens,
    cost: replyCost(msg.model, u), ctx: tokens.input + tokens.cacheRead + write,
  };
}

export { codexEvent };

/** An agy transcript line's reply (PLANNER_RESPONSE), or null. Its input_tokens leave the cache reads out. */
export function geminiReply(line, fallbackMs) {
  if (!line.includes('"PLANNER_RESPONSE"')) return null;
  let e; try { e = JSON.parse(line); } catch { return null; }
  if (e?.type !== "PLANNER_RESPONSE") return null;
  const tokens = { ...zeroTokens(), input: n(e.input_tokens), output: n(e.output_tokens), cacheRead: n(e.cache_read_tokens) };
  if (tokens.input + tokens.output + tokens.cacheRead <= 0) return null;
  return { id: "", ms: timeOf(e.created_at, fallbackMs), model: e.model ? String(e.model) : null, tokens, cost: null, ctx: tokens.input + tokens.cacheRead };
}

// ---------------------------------------------------------------- owners

/** The registry's recorded sessions, every well-named project's (wellNamed): session id → { project, member, task, agent }. */
export function registrySessions(projects, stateOf = stateFor) {
  const out = new Map();
  for (const p of projects.filter(wellNamed)) {
    const history = readJson(path.join(stateOf(p.name), "sessions.json"), {})?.history ?? {};
    for (const [member, list] of Object.entries(history)) {
      if (Array.isArray(list)) for (const h of list) if (h?.session) out.set(String(h.session), { project: p.name, member, task: h.task ?? null, agent: h.agent ?? "claude" });
    }
  }
  return out;
}

/** A Claude transcript folder's owner: { project, member } ("pm" for the project's root), or nulls. */
export function claudeOwner(folder, projects) {
  for (const p of projects) {
    if (folder === dashed(p.root)) return { project: p.name, member: "pm" };
    const team = dashed(p.root + "-team") + "-";
    if (folder.startsWith(team) && folder.length > team.length) return { project: p.name, member: folder.slice(team.length) };
  }
  return { project: null, member: null };
}

/** A Codex session's owner by its cwd: { project, member, card?, via? } (`via`: the Claude session whose scratchpad it ran
 *  in, whose project, member and card it takes). */
export function codexOwner(cwd, projects, { tmp = TMP, claudeTmp = CLAUDE_TMP } = {}) {
  const none = { project: null, member: null };
  if (!cwd) return none;
  const o = ownerOf(cwd, projects.map(p => p.root));
  if (o) {
    const [name, member] = o.split(" ");
    return { project: projects.find(p => path.basename(p.root) === name)?.name ?? name, member: member ?? "pm" };
  }
  if (cwd.startsWith(tmp + "/ringmaster/")) {
    const [project, member] = cwd.slice(tmp.length + "/ringmaster/".length).split("/");
    return { project: project || null, member: member || null };
  }
  if (cwd.startsWith(claudeTmp + "/")) {
    const sid = cwd.slice(claudeTmp.length + 1).split("/")[1];
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(sid ?? "")) return { ...none, via: sid };
  }
  return none;
}

// ---------------------------------------------------------------- the scanner

const addCount = (c, r) => {
  for (const k of Object.keys(c.tokens)) c.tokens[k] += r.tokens[k] ?? 0;
  c.cost = c.cost === null || r.cost === null ? null : c.cost + r.cost;
  const s = slotOf(r.ms);
  if (!c.slots.includes(s)) { c.slots.push(s); c.slots.sort((a, b) => a - b); }
  c.replies++;
  const b = ctxBucket(r.ctx);
  c.ctx[b] = (c.ctx[b] ?? 0) + 1;
};
const mergeCount = (into, c) => {
  for (const k of Object.keys(into.tokens)) into.tokens[k] += c.tokens[k] ?? 0;
  into.cost = into.cost === null || c.cost === null ? null : into.cost + c.cost;
  into.slots = [...new Set([...into.slots, ...c.slots])].sort((a, b) => a - b);
  into.replies += c.replies;
  for (const [b, k] of Object.entries(c.ctx)) into.ctx[b] = (into.ctx[b] ?? 0) + k;
};
const MODEL_NONE = ""; // a reply with no model is keyed under this in `counts`; its row's model is null
const DAY = /^\d{4}-\d\d-\d\d$/; // a day's key, before a path is made from it (T945)
const sorted = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => Number(a[0]) - Number(b[0])));

/**
 * The daily rows' scanner. scan(now) brings the day files under `dir` up to date with what the logs gained since the
 * last scan (this process's, or one before it: the cursor is read from `dir`/cursor.json). `projects` is the registered
 * projects ([{ name, root }], or a function giving them at each scan); `stateOf(name)` the project's state folder, where
 * its registry (sessions.json) is. A file that can't be read, and a day file that can't be parsed, are logged and left
 * alone: the file is read again next scan, the day file never overwritten. A day file that is a link leading outside `dir`
 * isn't looked for, read or written (T932, T945). The rows of a day that wasn't written wait in the cursor (`owed`) for the
 * next scan; those of a day in the cursor that isn't a date are logged and dropped. When `dir` itself or the cursor is such
 * a link, the scan throws before it reads or writes anything.
 */
export function rowsScanner({ projects = [], m = machine(), dir = usageDaysDir(), stateOf = stateFor, tmp = TMP, claudeTmp = CLAUDE_TMP, maxAgeDays = MAX_AGE_DAYS,
  log = (s) => console.error(s) } = {}) {
  const claudeRoot = m.path.join(claudeDir(m), "projects");
  const sources = [
    { agent: "claude", roots: [claudeRoot] },
    { agent: "codex", roots: null },
    { agent: "gemini", roots: [agyBrain(m)], only: "transcript_full.jsonl" },
  ];
  const cursorFile = path.join(dir, "cursor.json");
  let files = null, owed = {}, cursorText = ""; // owed: day → [[row key, row | null]] not written yet

  const load = () => {
    if (files) return;
    try { cursorText = fs.readFileSync(cursorFile, "utf8"); ({ files, owed } = JSON.parse(cursorText)); } catch { files = {}; owed = {}; cursorText = ""; }
    if (!files || typeof files !== "object") files = {};
    owed = Object.fromEntries(Object.entries(owed ?? {}).filter(([day, l]) => DAY.test(day) && Array.isArray(l) && l.every(Array.isArray)));
  };
  const sessionKey = (f) => `${f.agent}\t${f.session}`;
  const ownerKey = (f) => JSON.stringify([f.project, f.member, f.card]);
  const allKeys = (f) => new Set(Object.entries(f.counts).flatMap(([day, ms]) => Object.keys(ms).map(mo => `${day}\t${mo}`)));
  const isSub = (file) => file.split(path.sep).includes("subagents");
  /** The entry that speaks for a session: its main transcript (not a sub-agent's), else any. */
  const lead = (byS, key) => { const l = byS.get(key) ?? []; return l.find(f => !f.sub) ?? l[0] ?? null; };

  function create(agent, root, file) {
    const rel = path.relative(root, file).split(path.sep);
    const f = { agent, size: 0, mtime: 0, offset: 0, session: null, model: null, project: null, member: null, card: null, recent: [], counts: {} };
    if (agent === "claude") {
      const sub = rel.includes("subagents");
      f.session = sub ? rel[rel.indexOf("subagents") - 1] : rel.at(-1).replace(/\.jsonl$/, "");
      if (sub) f.sub = true;
      f.folder = rel[0];
    } else if (agent === "gemini") f.session = rel[0];
    else {
      f.session = rel.at(-1).replace(/\.jsonl$/, ""); // until its session_meta says
      f.events = {};
    }
    return f;
  }

  /** Read `file` from `f.offset` into `f`; resolves to the set of `${day}\t${model}` its counts gained. */
  async function read(f, file, st, ctx) {
    const gained = new Set();
    const seen = new Set(f.recent), order = [...f.recent];
    const add = (r, model) => {
      const day = localDate(r.ms), key = model ?? MODEL_NONE;
      const c = ((f.counts[day] ??= {})[key] ??= emptyCount());
      addCount(c, r);
      gained.add(`${day}\t${key}`);
    };
    // a PM session takes many cards: no handover names its own
    const handover = f.agent === "claude" && !f.sub && !f.handed && f.member !== "pm";
    f.offset = await readLines(file, f.offset, (l) => {
      if (f.agent === "claude") {
        if (handover && !f.handed && l.includes('"user"') && (l.includes("cross-session-message") || l.includes("Another Claude session sent a message") || l.includes(" on the board) on the "))) {
          let e; try { e = JSON.parse(l); } catch {}
          if (e?.type === "user") {
            const t = userText(e);
            if (!e.isSidechain && HANDOVER.test(t)) { f.handed = true; f.card = briefId(t) ?? f.card; }
            return;
          }
        }
        const r = claudeReply(l, st.mtimeMs);
        if (!r) return;
        // each reply once within this file (its later lines repeat the usage); not across files: none were found
        // in two files on real logs (T468 report), so no machine-wide id set is kept
        if (r.id) { if (seen.has(r.id)) return; seen.add(r.id); order.push(r.id); }
        add(r, r.model);
      } else if (f.agent === "codex") {
        const e = codexEvent(l, st.mtimeMs);
        if (!e) return;
        if (e.meta) {
          if (e.meta.session) f.session = e.meta.session;
          if (e.meta.model && !f.model) f.model = e.meta.model;
          f.cwd = e.meta.cwd;
          Object.assign(f, ctx.codexOwner(e.meta.cwd));
        } else if (e.model) f.model = e.model;
        else if (e.reply) {
          const { id, ms, tokens } = e.reply;
          if (f.events[id]?.[0] <= ms) return;
          f.events[id] = [ms, f.model, tokens.input, tokens.output, tokens.cacheRead, tokens.cacheWrite5m];
          gained.add(`${localDate(ms)}\t${f.model ?? MODEL_NONE}`);
        }
      } else {
        const r = geminiReply(l, st.mtimeMs);
        if (r) { add(r, r.model); if (r.model) f.model = r.model; }
      }
    });
    f.recent = order.slice(-RECENT);
    f.size = st.size; f.mtime = st.mtimeMs;
    return gained;
  }

  return {
    /** One scan: { read: files read, wrote: day files written }. */
    async scan(now = Date.now()) {
      stateFile(dir, "cursor.json");
      load();
      const list = (typeof projects === "function" ? projects() : projects).filter(wellNamed);
      const reg = registrySessions(list, stateOf);
      const cutoff = now - maxAgeDays * DAY_MS;
      const touched = new Map(); // session key → Set(`${day}\t${model}`)
      const touch = (f, keys) => { if (!keys.size) return; const k = sessionKey(f); const s = touched.get(k) ?? new Set(); for (const x of keys) s.add(x); touched.set(k, s); };
      const live = new Set();
      let readCount = 0;
      // the sessions as the cursor knows them: a Codex run in a Claude scratchpad takes that Claude session's owner
      const claudeInfo = (sid) => {
        let best = null;
        for (const f of Object.values(files)) if (f.agent === "claude" && f.session === sid && (!best || (best.sub && !f.sub))) best = f;
        return best ? { project: best.project, member: best.member, card: best.card } : null;
      };
      const ctx = {
        codexOwner: (cwd) => {
          const o = codexOwner(cwd, list, { tmp, claudeTmp });
          if (!o.via) return { project: o.project, member: o.member, card: o.card ?? null, via: null };
          const c = claudeInfo(o.via);
          return { project: c?.project ?? null, member: c?.member ?? null, card: c?.card ?? null, via: o.via };
        },
      };
      for (const src of sources) {
        const found = [];
        const roots = src.roots ?? await codexRoots(m, list.map(p => stateOf(p.name)));
        for (const root of roots) for (const file of await jsonlFiles(root, src.only)) found.push([root, file]);
        // a session's own transcript before its sub-agents', so they find its owner and card
        found.sort((a, b) => (isSub(a[1]) - isSub(b[1])) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
        for (const [root, file] of found) {
          let st; try { st = await fs.promises.stat(file); } catch { continue; }
          let f = files[file];
          if (!f && st.mtimeMs < cutoff) continue;
          live.add(file);
          // Pre-T671 cursors only have a last total. Rebuild their event keys once.
          const migrate = f?.agent === "codex" && !f.events;
          if (f && !migrate && f.size === st.size && f.mtime === st.mtimeMs) continue;
          const before = f ? structuredClone(f) : null;
          if (!f) f = create(src.agent, root, file);
          if (f.agent === "claude") Object.assign(f, claudeOwner(f.folder, list));
          const ownerWas = before ? ownerKey(before) : null;
          if (before && (migrate || st.size < f.offset)) {
            // shrunk or migrating: its counts come out of its rows, then it's read again from the start
            touch(f, allKeys(f));
            if (f.agent === "codex") f.events = {};
            Object.assign(f, { offset: 0, recent: [], counts: {}, total: undefined, handed: undefined });
          }
          let gained;
          try { gained = await read(f, file, st, ctx); } catch (e) {
            log(`board: usage daily rows couldn't read ${file}: ${e?.message ?? e}`);
            if (before) files[file] = before; // as it was: read again next scan
            continue;
          }
          readCount++;
          files[file] = f;
          if (f.agent === "claude") {
            if (f.sub) {
              const main = Object.values(files).find(x => x.agent === "claude" && !x.sub && x.session === f.session);
              if (main?.card) f.card = main.card;
            } else if (!f.card) f.card = briefPathId(reg.get(f.session)?.task) ?? null;
          } else if (f.agent === "gemini") {
            const r = reg.get(f.session);
            if (r?.agent === "agy") Object.assign(f, { project: r.project, member: r.member, card: briefPathId(r.task) ?? null });
          }
          touch(f, gained);
          // a new owner or card: every day it, and its session's other files (a sub-agent on another model holds its own
          // rows), counted in is rewritten with it
          if (ownerWas !== null && ownerWas !== ownerKey(f)) {
            const sk = sessionKey(f);
            for (const x of Object.values(files)) if (sessionKey(x) === sk) {
              if (x !== f && x.sub && !f.sub) x.card = f.card;
              touch(x, allKeys(x));
            }
          }
        }
      }
      for (const file of Object.keys(files)) if (!live.has(file)) delete files[file];

      // the rows each touched (session, day, model) now sums to
      const byS = new Map();
      for (const f of Object.values(files)) { const k = sessionKey(f); (byS.get(k) ?? byS.set(k, []).get(k)).push(f); }
      // A resumed file can overlap an archive only in part. Rebuild just the
      // affected session from its compact cursor entries, keeping the earliest
      // copy of each event even if a later replay used a different model/day.
      for (const [sk, group] of byS) {
        if (group[0].agent !== "codex" || !touched.has(sk)) continue;
        const unique = new Map();
        for (const f of group) {
          if (!f.events) continue; // unreadable legacy file
          touch(f, allKeys(f));
          f.counts = {};
          for (const [id, event] of Object.entries(f.events)) {
            if (!unique.has(id) || event[0] < unique.get(id).event[0]) unique.set(id, { f, event });
          }
        }
        for (const { f, event } of unique.values()) {
          const [ms, model, input, output, cacheRead, cacheWrite5m] = event;
          const day = localDate(ms), key = model ?? MODEL_NONE;
          const c = ((f.counts[day] ??= {})[key] ??= emptyCount());
          addCount(c, { ms, tokens: { input, output, cacheRead, cacheWrite5m }, cost: null, ctx: input + cacheRead + cacheWrite5m });
        }
        for (const f of group) touch(f, allKeys(f));
      }
      const byDay = new Map(Object.entries(owed).map(([day, l]) => [day, new Map(l)])); // day → Map(row key → row | null)
      for (const [sk, keys] of touched) {
        const [agent, session] = sk.split("\t");
        const owner = lead(byS, sk);
        for (const dk of keys) {
          const [day, mk] = dk.split("\t");
          const sum = emptyCount();
          let any = false;
          for (const f of byS.get(sk) ?? []) { const c = f.counts[day]?.[mk]; if (c) { mergeCount(sum, c); any = true; } }
          const model = mk === MODEL_NONE ? null : mk;
          const row = any ? {
            day, agent, session, project: owner?.project ?? null, member: owner?.member ?? null, card: owner?.card ?? null, model,
            tokens: sum.tokens, cost: sum.cost === null ? null : round(sum.cost), pricesAt: PRICES_AT, slots: sum.slots, replies: sum.replies, ctx: sorted(sum.ctx),
          } : null;
          (byDay.get(day) ?? byDay.set(day, new Map()).get(day)).set(`${agent}\t${session}\t${mk}`, row);
        }
      }
      const today = localDate(now);
      const there = (day) => { try { return fs.existsSync(stateFile(dir, `${day}.json`)); } catch { return false; } }; // refused: the loop says so
      if (!byDay.has(today) && !there(today)) byDay.set(today, new Map());
      let wrote = 0;
      owed = {};
      for (const [day, changes] of byDay) {
        if (!DAY.test(day)) { log(`board: usage daily rows: ${JSON.stringify(day)} in the cursor isn't a date; left out`); continue; }
        const later = (why) => { log(`board: usage daily rows: ${why}`); owed[day] = [...changes]; };
        let had = null, file;
        try { file = stateFile(dir, `${day}.json`); } catch (e) { later(`${day} not written: ${e?.message ?? e}`); continue; }
        if (fs.existsSync(file)) {
          had = readJson(file, null);
          if (!Array.isArray(had?.rows)) { later(`${file} can't be read; left as it is`); continue; }
        }
        const rows = new Map((had?.rows ?? []).map(r => [`${r.agent}\t${r.session}\t${r.model ?? MODEL_NONE}`, r]));
        for (const [k, row] of changes) { if (row) rows.set(k, row); else rows.delete(k); }
        const out = { v: V, rows: [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([, r]) => r) };
        if (had && JSON.stringify(had) === JSON.stringify(out)) continue;
        try { writeState(dir, `${day}.json`, out); } catch (e) { later(`${day} not written: ${e?.message ?? e}`); continue; }
        wrote++;
      }
      const text = JSON.stringify(Object.keys(owed).length ? { files, owed } : { files });
      if (text !== cursorText) {
        writeStateText(dir, "cursor.json", text);
        cursorText = text;
      }
      return { read: readCount, wrote };
    },
  };
}
