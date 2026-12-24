// The PM's vitals for the board's header (T31, D273, D274): what the PM's session is doing, since when, and its
// context size. Read from outside the session, the way core/sessions.mjs reads members':
// - the PM is the live Claude session named the project's pmName (pm-<project>, D252; `ringmaster pm` names it);
// - working / idle and since when: Claude Code's ~/.claude/sessions/<pid>.json (`status`, `statusUpdatedAt`), so the
//   timer counts the current turn and restarts at each change (D274);
// - waiting on you: the machine's `promptStates` folder says that session is at a permission prompt (and since when);
// - tokens: the newest reply's context in its transcript (core/transcript.mjs, as the PM's guard reads it);
// - compactions (T50): how many times this session was compacted (core/pm-compactions.mjs); the newest restart from the
//   board and its step (core/pm-restart.mjs);
// - stuck (T172): at a prompt or dialog 5 minutes, or an `asked` restart no doorbell picked up (core/pm-restart.mjs,
//   stuckOf), with what it waits on and when its handoff was last written: the board offers Restart anyway. Without the
//   machine's promptStates, an unanswered AskUserQuestion in its transcript counts, as T171's watchdog reads it;
// - a forced restart (T172) running, or ended in the last two minutes, with no PM session (the old one ended, the fresh
//   one not yet live): state `down`, so its steps still show;
// - cost (D303): the conversation so far, its transcript and its sub-agents', every reply once, priced by T40's
//   replyCost (core/stats.mjs: by model, cache tokens and fast mode included). A model it can't price leaves the cost
//   null, never a guess. Read incrementally: each file only from where the last pulse stopped; a lot at once (the first
//   read after the board starts) in pieces in the background, the last cost standing meanwhile (T912).
// Anything missing (no PM running, a file unreadable, a status it doesn't know) gives null: the header shows nothing
// rather than a wrong number. Tokens alone may be null while the rest is known.
import fs from "node:fs";
import { CLAUDE_PROJECTS, MACHINE, stateFor } from "../paths.mjs";
import { compactionsOf } from "../pm-compactions.mjs";
import { callText, pendingUse } from "../permission.mjs";
import { pmFile, readRestart, restartRunning, stuckOf } from "../pm-restart.mjs";
import { proc } from "../proc.mjs";
import { readJson } from "../queue-lib.mjs";
import { liveSessions } from "../sessions.mjs";
import { replyCost } from "../stats.mjs";
import { lastContext } from "../transcript.mjs";

// "shell": a Bash call running mid-turn (T348), still working
const STATES = { busy: "working", shell: "working", idle: "idle" };

/** The transcript's context, read again only when the file changed (the pulse asks every few seconds). */
const cache = new Map();
function tokens(file) {
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  const key = `${st.mtimeMs}:${st.size}`, hit = cache.get(file);
  if (hit?.key === key) return hit.n;
  const n = lastContext(file) || null;
  cache.set(file, { key, n });
  return n;
}

/** Each transcript's replies so far (message id -> { model, usage }), and how far it has been read. A reply's usage
 *  repeats on each of its content blocks' lines: the last one read is the final count. */
const reads = new Map();
/** A file's replies, after reading on from where it had got to, `most` bytes at the most. */
function replies(file, most = Infinity) {
  let size;
  try { size = fs.statSync(file).size; } catch { reads.delete(file); return null; }
  let r = reads.get(file);
  if (!r || size < r.offset) r = { offset: 0, rest: Buffer.alloc(0), replies: new Map() }; // new, or rewritten shorter
  if (size > r.offset) {
    let buf;
    try {
      const fd = fs.openSync(file, "r");
      try {
        buf = Buffer.alloc(Math.min(size - r.offset, most));
        buf = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, r.offset));
      } finally { fs.closeSync(fd); }
    } catch { return null; }
    const all = Buffer.concat([r.rest, buf]), end = all.lastIndexOf(0x0a);
    // a line still being written waits for the next read; only the lines with a usage are decoded: most of a transcript
    // is what tools answered (T912)
    for (let at = 0, i; (i = all.indexOf('"usage"', at)) >= 0 && i < end;) {
      const stop = all.indexOf(0x0a, i);
      try {
        const j = JSON.parse(all.toString("utf8", all.lastIndexOf(0x0a, i) + 1, stop)), m = j.message;
        if (j.type === "assistant" && m?.usage && m.model && m.model !== "<synthetic>") r.replies.set(m.id ?? j.uuid, { model: m.model, usage: m.usage });
      } catch {}
      at = stop + 1;
    }
    r.rest = Buffer.from(all.subarray(end + 1));
    r.offset += buf.length;
  }
  reads.set(file, r);
  return r.replies;
}
/** How much of a file is still to be read. */
function unread(file) {
  try { const { size } = fs.statSync(file), at = reads.get(file)?.offset ?? 0; return size < at ? size : size - at; } catch { return 0; }
}

/** More than this unread is read in the background, this much between two turns of the loop. */
const PIECE = 1024 * 1024;
const running = new Map(); // a conversation's main transcript -> its background read
const costs = new Map(); // and its last cost
/** Reads a conversation's transcripts to their ends, a piece at a time with the loop free in between, then its cost. */
async function readOn(files) {
  for (const f of files) {
    for (let left = unread(f); left > 0;) {
      await new Promise(go => setImmediate(go));
      replies(f, PIECE);
      const now = unread(f);
      if (now >= left) break; // it can't be read, or grows as fast: the next read goes on from here
      left = now;
    }
  }
  return total(files);
}
/** Settles once the background reads now running are done. */
export const costsRead = () => Promise.all(running.values());

/** The $ cost of a conversation's transcripts (the main one first; sub-agents' after), or null when the main one can't be
 *  read or any reply's model has no price. With a lot unread it is the last cost (null at first) until the rest is read:
 *  the next pulse has the new one. */
export function conversationCost(files) {
  const main = files[0];
  if (!running.has(main)) {
    if (files.reduce((n, f) => n + unread(f), 0) <= PIECE) { const cost = total(files); costs.set(main, cost); return cost; }
    running.set(main, readOn(files).then(cost => { costs.set(main, cost); }).catch(() => {}).then(() => { running.delete(main); }));
  }
  return costs.get(main) ?? null;
}
function total(files) {
  let cost = 0;
  for (const [i, f] of files.entries()) {
    const rs = replies(f);
    if (!rs) { if (i === 0) return null; continue; }
    for (const { model, usage } of rs.values()) {
      const c = replyCost(model, usage);
      if (c === null) return null;
      cost += c;
    }
  }
  return Math.round(cost * 1e6) / 1e6;
}
/** A session's transcripts: its own, then its sub-agents' (<id>/subagents/*.jsonl). */
function transcripts(file) {
  const sub = file.replace(/\.jsonl$/, "") + "/subagents";
  let extra = [];
  try { extra = fs.readdirSync(sub).filter(f => f.endsWith(".jsonl")).sort().map(f => `${sub}/${f}`); } catch {}
  return [file, ...extra];
}

/** At a permission prompt: the desktop hook's file for this session says "waiting". Its `since` is in seconds. */
function prompt(s) {
  const dir = MACHINE.promptStates ?? "";
  if (!dir) return null;
  const h = readJson(`${dir}/claude-${s.sessionId}.json`, null);
  return h && h.pid === s.pid && h.state === "waiting" && Number(h.since) > 0 ? Number(h.since) * 1000 : null;
}

/** The newest call with no result in a transcript (permission.mjs, pendingUse), read again only when the file changed. */
const pending = new Map();
function pendingOf(file) {
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  const key = `${st.mtimeMs}:${st.size}`, hit = pending.get(file);
  if (hit?.key === key) return hit.use;
  const use = pendingUse(file);
  pending.set(file, { key, use });
  return use;
}
/** T172: at a prompt or dialog, as T171's watchdog reads it: since when (ms), what it waits on, whether a dialog; or null. */
function promptOf(s, file, waitingSince) {
  if (MACHINE.promptStates && !waitingSince) return null;
  const use = file ? pendingOf(file) : null;
  const since = waitingSince ?? (use?.name === "AskUserQuestion" ? use.at : 0);
  return since ? { since, what: use ? callText(use.name, use.input) : "", dialog: use?.name === "AskUserQuestion" } : null;
}
const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return null; } };
/** How long a forced restart's end shows with no PM (the board's RECENT_MS, board/src/vitals.ts). */
const DOWN_MS = 2 * 60_000;

/** A live non-Claude PM recorded in `<state>/pm.json` (e.g. `agy` via `core/pm-agy.mjs`), or undefined. */
function pmRecordSession(p) {
  const rec = readJson(pmFile(stateFor(p.name)), null);
  if (!rec || !rec.harness || rec.harness === "claude" || !rec.pid) return undefined;
  if (!proc.alive(rec.pid, rec.start)) return undefined;
  return {
    harness: rec.harness,
    pid: Number(rec.pid),
    procStart: rec.start ?? "",
    sessionId: rec.conversationId ?? "",
    cwd: p.project ?? "",
    model: rec.model ?? "",
    status: rec.state ?? "idle",
    statusUpdatedAt: Number(rec.since) || Date.parse(rec.at) || Date.now(),
    transcriptPath: rec.transcriptPath ?? "",
  };
}

/** The PM's live session (Claude session named pmName, else a live non-Claude PM in `<state>/pm.json`), or undefined. */
export function pmSession(p) {
  const claude = liveSessions().filter(x => x.name === p.pmName).sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0];
  if (claude) return { ...claude, harness: "claude" };
  return pmRecordSession(p);
}

/**
 * The PM's vitals for a project, or null when its PM isn't running or can't be read.
 * @param {{ pmName: string, name: string }} p a project's paths (paths.mjs, projectPaths)
 * @param {{ usage?: boolean }} [o] usage false: without its tokens and cost, which take reading its transcripts
 * @returns {import("../types").PmVitals | null}
 */
export function pmVitals(p, { usage = true } = {}) {
  const s = pmSession(p), restart = readRestart(stateFor(p.name)), now = Date.now();
  if (!s) {
    if (!restart?.forced || !(restartRunning(restart, now) || now - Date.parse(restart.updated) < DOWN_MS)) return null;
    return { state: "down", since: Date.parse(restart.at), tokens: null, cost: null, restart };
  }
  if (s.harness && s.harness !== "claude") {
    const state = s.status === "working" ? "working" : "idle";
    const since = Number(s.statusUpdatedAt) || now;
    const stuck = stuckOf(null, restart, now);
    return {
      state, since,
      harness: s.harness,
      ...(s.model ? { model: s.model } : {}),
      tokens: usage && s.transcriptPath ? tokens(s.transcriptPath) : null,
      cost: null,
      compactions: compactionsOf(stateFor(p.name), s.sessionId),
      restart,
      ...(stuck ? { stuck: { ...stuck, handoffAt: mtime(p.handoff) } } : {}),
    };
  }
  const file = s.sessionId ? `${CLAUDE_PROJECTS}/${s.cwd.replace(/[^A-Za-z0-9]/g, "-")}/${s.sessionId}.jsonl` : "";
  const waitingSince = prompt(s);
  const state = waitingSince ? "waiting" : STATES[s.status], since = waitingSince ?? Number(s.statusUpdatedAt);
  if (!state || !(since > 0)) return null;
  const stuck = stuckOf(promptOf(s, file, waitingSince), restart, now);
  return {
    state, since, harness: "claude", tokens: usage && file ? tokens(file) : null, cost: usage && file ? conversationCost(transcripts(file)) : null, compactions: compactionsOf(stateFor(p.name), s.sessionId), restart,
    ...(stuck ? { stuck: { ...stuck, handoffAt: mtime(p.handoff) } } : {}),
  };
}
