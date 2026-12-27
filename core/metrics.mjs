#!/usr/bin/env node
// The release metrics (T181, M4 of the metrics plan, private/specs/T177-plan.md): per release window, is the harness
// getting more done for less of the designer's time and money, while it breaks less?
//
// - Windows: a tagged release's window runs from the previous tag's `at` to its own (releases.json); the first runs from
//   the start. Its merged cards are its `items`.
// - The PM's cost (banked, pm-cost.json): the PM's transcripts (the project's own Claude folder, sub-agents included)
//   are deleted after 30 days, so each window's sum is kept once it's worked out and never shrinks after.
//
// - The snapshot (<data>/metrics/<version>.json, v 1, the plan's "Snapshot shape"): each metric as the plan defines
//   it, from what's kept. A field the data can't fill honestly is null and named in `partial`, never guessed: a window
//   that starts before a recording began (RECORDED_SINCE, the bell's first line, the project's first commit) can't fill
//   what only that recording keeps.
// - The whole suite's time (T340, `suite`): the mean secs of the window's passing whole-suite runs on the PC, from
//   heavy's times (<state>/heavy-times.jsonl, kept since 2026-11-22): the config's suite or the package's test script,
//   run bare (isWholeSuite); null, and partial, with none.
//
// - v 2 (T376, T375's metrics 1 to 3 and its "Free" list): refusals by rule and role (`refused` events), send-backs by
//   why, check time per merged card (heavy's times: red runs, rerun-passes, minutes running and waiting), run items in
//   "you", card time (first slot-task in <state>/agents.jsonl to the merge), PM replies and sessions ended with no done
//   (slot-exit-undone) per merged card. Breakages count a repair only when its `fixes` names a card merged in the
//   BREAK_DAYS before it (older ones, `old` and none are shown apart), and incidents are split by type. `pr` events stay
//   out. Each new number is partial for a window that starts before its recording's first line. D-T375b adds status
//   questions (the asker's `question` events: tagged and status, status per merged card) and alarms (the watchdog's
//   `alarm-end` events by type: ended, not-now, cleared, acted, and the waved-off share).
// - Ask to main and follow-ups (T607, D-effqM; askAndFollowUps): `askToMain`, the median minutes from a card queued to
//   its merge on main, and its parts (queued to taken, taken to the member's first done, done to main), each less the
//   card's spans on the designer or a release (`held` events, decides and looks asked to answered); `followUps`, the
//   share of the window's cards queued with `--from` (from another card's review). Both from the events log, since its
//   first `started` carrying `queued`; null (and partial) when a card lacks an event, and before. Each part is its own
//   median, so the parts needn't add up to the total.
// - Changes (T374, D-T374): a change watches a signal (its brief's `Watch:` line, kept by the merge as a `watch` event);
//   a week after its merge, watchResult compares it per merged card for the week before against the week after, with
//   card time and PM replies per card beside it, and the check-in keeps each result once (`watch-result`). `metrics
//   show` lists each release's changes with theirs.
//
//   ringmaster metrics bank                  bank the PM's cost per tagged window into <data>/metrics/pm-cost.json
//   ringmaster metrics show <v>              <v>'s snapshot (computed now if it isn't written) and its deltas against
//                                            the previous release and the first comparable one (3+ merged cards), and
//                                            its Changes (T374): each card merged in it with its Watch signal and
//                                            better / same / worse / too few / still waiting
//   ringmaster metrics backfill [--dry] [--force]   bank the PM's cost, then write each tagged release's snapshot not
//                                            yet written (--force: every one, again); one already written gets
//                                            only its `suite` filled again (T340)
//   ringmaster metrics repairs [--areas <json>] [--write]   the past fix lines with no repair event: a table of each
//                                            one's proposed area (from --areas, else its merge's files); --write logs them
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { isMain, readJson, writeJson } from "./queue-lib.mjs";
import { PRICES_AT, doneCode, eachLine, leadingId, measure, taskIds, transcriptDir } from "./stats.mjs";
import { REVIEW_CLASSES } from "./review-classes.mjs";
import { AREAS, INCIDENT_TYPES, WATCH_DAYS, WATCH_SIGNALS, append, dueWatches, eventsFile, incidentType, readEvents, repairEvent } from "./metrics-events.mjs";
import { branchCodes } from "./board/origins.mjs";
import { approves, lookApproves } from "./merge.mjs";
import { finalCodes } from "./board/progress.mjs";
import { CATEGORIES, UNCATEGORISED, readCategories } from "./categories.mjs";

/* ---------------- windows ---------------- */

/** The tagged releases as windows, oldest first: [{ version, from, to, items }] (`from` null for the first). */
export function windows(releases) {
  const tagged = (releases ?? []).filter(v => v?.status === "tagged" && v.at).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return tagged.map((v, i) => ({ version: v.version, from: i ? tagged[i - 1].at : null, to: v.at, items: [...(v.items ?? [])] }));
}

/** True when `at` (ISO) falls in window `w`: after its `from` (any time, for the first), up to and including its `to`. */
export const inWindow = (w, at) => {
  const t = Date.parse(at ?? "");
  return Number.isFinite(t) && (w.from === null || t > Date.parse(w.from)) && t <= Date.parse(w.to);
};

/* ---------------- the PM's wakes (T461) ---------------- */

/** What woke the PM, as the cost review (private/specs/pm-cost-review.md) splits it: a member's message, the harness's
 *  check-in, the designer on the board (an answer, a queued card, a cancel), a Stop guard's send-back, a sub-agent's
 *  (the reviewer's) hand-back, anything else (the PM's start, a chat line, a notice). */
export const WAKES = ["member", "checkin", "board", "guard", "reviewer", "other"];

/** The trigger of a prompt that woke the PM (one of WAKES), from its text. */
export function wakeTrigger(text) {
  const t = String(text ?? "").trimStart(), head = t.slice(0, 600);
  if (/^Stop hook feedback:/.test(t)) return "guard";
  if (/\[Subagent hand-back\]|<agent-message\b/.test(head)) return "reviewer";
  // a member's message, or its inbox line the doorbell passes on (pm-interactive.mjs formatBellLine: "eng1 asks: …")
  if (/<cross-session-message\b/.test(head) || /^[\w.-]+ (asks|is blocked): "/.test(t)) return "member";
  if (/^(Check-in\b|The harness's check-in)/.test(t)) return "checkin";
  // the board's events as the doorbell words them (formatBellLine)
  if (/^(The designer\b|Designer\b|Queued by the designer|Dropped:|Start todo:|Board (question|event)\b)/.test(t)) return "board";
  return "other";
}

/** Not a wake: a line Claude Code adds after a prompt (an image's size, a reminder, a command's echo), or the summary a
 *  compaction starts the conversation again with. */
const NOT_WAKE = /^(\[Image\b|<system-reminder>|<local-command|<command-|Caveat:|This session is being continued)/;

/** A transcript line's wake: its trigger when it is a prompt that starts one of the PM's own turns (a user line with
 *  text and no tool result, not a sub-agent's, not a meta line), else null. */
export function wakeOf(l) {
  if (l?.type !== "user" || l.isSidechain || l.isCompactSummary) return null;
  // another session's message (a member's, a sub-agent's hand-back) comes as a meta line from a peer
  if (l.origin?.kind === "peer") return l.origin.handback || /^\[Subagent hand-back\]/.test(l.origin.body ?? "") ? "reviewer" : "member";
  if (l.isMeta) return null;
  const c = l.message?.content;
  let text = null;
  if (typeof c === "string") text = c;
  else if (Array.isArray(c) && !c.some(b => b?.type === "tool_result")) text = c.find(b => b?.type === "text")?.text ?? null;
  if (text === null || NOT_WAKE.test(text.trimStart())) return null;
  return wakeTrigger(text);
}

/* ---------------- the PM's cost ---------------- */

/** A transcript line kept for the cost: an assistant reply's usage (`sidechain` when a sub-agent's), or a prompt that
 *  woke the PM as { type: "wake", wake } (wakeOf, T461); nothing else (a transcript is mostly tool output). */
const reduce = (l, session) => {
  const m = l?.message;
  if (l?.type === "user") {
    const wake = wakeOf(l);
    return wake ? { type: "wake", timestamp: l.timestamp, session, wake, message: { id: `wake:${l.uuid ?? l.timestamp}` } } : null;
  }
  if (l?.type !== "assistant" || !m?.usage || !m.model) return null;
  return { type: "assistant", timestamp: l.timestamp, session, ...(l.isSidechain ? { sidechain: true } : {}), message: { id: m.id ?? l.uuid, model: m.model, usage: m.usage } };
};

/** Streams `file`'s replies into `keep` (by session and reply id, the last line of each: its final usage); a file that
 *  can't be read is skipped. Never holds more than one line of the file. */
async function streamReplies(file, session, keep) {
  const { createReadStream } = fs;
  const { createInterface } = await import("node:readline");
  try {
    const rl = createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
    for await (const l of rl) {
      // a cheap test first: only an assistant line with usage, or a prompt (a user line with no tool result), is parsed
      if (!(l.includes('"assistant"') && l.includes('"usage"')) && !(l.includes('"user"') && !l.includes('"tool_result"'))) continue;
      let r = null;
      try { r = reduce(JSON.parse(l), session); } catch {}
      if (r) keep.set(`${session}\u0000${r.message.id}`, r);
    }
  } catch {}
}

/**
 * The PM's replies in `dir` (a project's Claude folder), sub-agents' too, each reduced to { type, timestamp, session,
 * message: { id, model, usage } }: { lines, oldest }. Each file is streamed, never read whole (the folder runs to
 * gigabytes). A file last written before `since` (ms; the earliest window not yet banked) is skipped: it holds nothing
 * for that window. `oldest` is the oldest reply left, or a skipped file's time when that's older (its lines are older
 * still), so the windows after it aren't taken for having lost transcripts.
 */
export async function pmLines(dir, { since = -Infinity } = {}) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")); } catch { return { lines: [], oldest: null }; }
  const keep = new Map();
  let skipped = Infinity;
  const take = async (file, id) => {
    let mtime = Infinity;
    try { mtime = fs.statSync(file).mtimeMs; } catch { return; }
    if (mtime < since) { skipped = Math.min(skipped, mtime); return; }
    await streamReplies(file, id, keep);
  };
  for (const f of files) {
    const id = f.slice(0, -6);
    await take(`${dir}/${f}`, id);
    let subs = [];
    try { subs = fs.readdirSync(`${dir}/${id}/subagents`).filter(s => s.endsWith(".jsonl")); } catch {}
    for (const s of subs) await take(`${dir}/${id}/subagents/${s}`, id);
  }
  const lines = [...keep.values()];
  const ts = lines.map(l => Date.parse(l.timestamp ?? "")).filter(Number.isFinite);
  const min = Math.min(skipped, ...ts);
  return { lines, oldest: Number.isFinite(min) ? new Date(min).toISOString() : null };
}

/* ---------------- the PM and members on Gemini (agy, T631) ---------------- */

/** agy's conversations folder: one <id>/.system_generated/logs/transcript_full.jsonl each (core/agy-member.mjs
 *  transcriptOf). RINGMASTER_AGY_BRAIN moves it (tests). */
export const agyBrain = () => process.env.RINGMASTER_AGY_BRAIN || os.homedir() + "/.gemini/antigravity-cli/brain";
/** The PM's SessionStart message (core/pm-agy.mjs injects playbook/PM.md): marks a conversation as the PM's, or one of
 *  its sub-agents' (they run its hooks too). */
const PM_START = "SessionStart hook:\n# The PM";
/** How many times `root` is named in `text` as a path of its own ("/x/game", not "/x/game-team"). */
const mentions = (text, root) => {
  let n = 0, i = 0;
  while ((i = text.indexOf(root, i)) !== -1) { i += root.length; if (!/[\w.-]/.test(text[i] ?? "")) n++; }
  return n;
};

/**
 * One agy transcript, read a line at a time: { pm, main, subs, lines, named }. `pm`: it opened with the PM's
 * SessionStart message; `main`: someone typed into it (a USER_EXPLICIT input; a sub-agent's has none); `subs`: the
 * sub-agents it created; `named`: { root: times named } for each of `roots`. `lines` are reduced as Claude's are
 * (`reduce`): each model call (PLANNER_RESPONSE) a reply, a compaction (CHECKPOINT) a reply on the side (its tokens
 * count, it isn't a turn), each typed input a wake; a sub-agent's all on the side. agy's input_tokens leave the cached
 * part out (cache_read_tokens), as Claude's do; it records no thinking tokens per call.
 */
export function agyTranscript(file, id, roots = []) {
  const out = { pm: false, main: false, subs: [], lines: [], named: Object.fromEntries(roots.map(r => [r, 0])) };
  let model = null;
  eachLine(file, (raw) => {
    for (const r of roots) out.named[r] += mentions(raw, r);
    if (raw.includes("Created the following subagent")) for (const m of raw.matchAll(/\\"conversationId\\":\s*\\"([0-9a-f-]{36})\\"/g)) out.subs.push(m[1]);
    let l = null;
    try { l = JSON.parse(raw); } catch { return; }
    const at = l.created_at;
    if (l.type === "SYSTEM_MESSAGE" && String(l.content ?? "").includes(PM_START)) out.pm = true;
    else if (l.type === "USER_INPUT" && l.source === "USER_EXPLICIT") {
      out.main = true;
      const text = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/.exec(String(l.content ?? ""))?.[1] ?? String(l.content ?? "");
      out.lines.push({ type: "wake", agy: true, timestamp: at, session: id, wake: wakeTrigger(text), message: { id: `wake:${id}:${l.step_index}` } });
    } else if (Number.isFinite(l.input_tokens) && (l.type === "PLANNER_RESPONSE" || l.type === "CHECKPOINT")) {
      if (l.model) model = l.model;
      const usage = { input_tokens: l.input_tokens, output_tokens: l.output_tokens ?? 0, cache_read_input_tokens: l.cache_read_tokens ?? 0 };
      out.lines.push({ type: "assistant", agy: true, timestamp: at, session: id, ...(l.type === "CHECKPOINT" ? { sidechain: true } : {}), message: { id: `${id}:${l.step_index}`, model: l.model ?? model ?? "gemini", usage } });
    }
  });
  if (!out.main) out.lines = out.lines.filter(l => l.type === "assistant").map(l => ({ ...l, sidechain: true }));
  return out;
}

/**
 * The PM's replies on agy for the project at `root`, as pmLines gives Claude's: { lines, oldest }. Its conversations are
 * the agy transcripts opened with the PM's SessionStart message (pm-agy.mjs keeps only the current one's id, in
 * <state>/pm.json); a typed-into one is `root`'s when it names `root` more than any other of `roots` (the registered
 * projects: its commands run there), a sub-agent goes with the conversation that created it (or, with none found, by
 * the same count). Every transcript is read (agy keeps them all in one folder, every project's and member's: a skipped
 * one couldn't say whose it was), so `oldest` is the oldest of `root`'s own lines.
 */
export function agyPmLines(root, roots = [root], { brain = agyBrain() } = {}) {
  let ids = [];
  try { ids = fs.readdirSync(brain); } catch { return { lines: [], oldest: null }; }
  const all = [...new Set([root, ...roots])];
  const read = [];
  for (const id of ids) {
    const file = `${brain}/${id}/.system_generated/logs/transcript_full.jsonl`;
    if (!fs.existsSync(file)) continue;
    const t = agyTranscript(file, id, all);
    if (t.pm) read.push({ id, ...t });
  }
  const owner = (t) => { const best = Math.max(...all.map(r => t.named[r])); const top = all.filter(r => t.named[r] === best); return best > 0 && top.length === 1 ? top[0] : null; };
  const mine = new Set(read.filter(t => t.main && owner(t) === root).map(t => t.id));
  const parentOf = new Map(read.filter(t => t.main).flatMap(t => t.subs.map(s => [s, t.id])));
  for (const t of read) if (!t.main && (parentOf.has(t.id) ? mine.has(parentOf.get(t.id)) : owner(t) === root)) mine.add(t.id);
  const lines = read.filter(t => mine.has(t.id)).flatMap(t => t.lines);
  const ts = lines.map(l => Date.parse(l.timestamp ?? "")).filter(Number.isFinite);
  return { lines, oldest: ts.length ? new Date(ts.reduce((a, b) => Math.min(a, b))).toISOString() : null };
}

/**
 * The tokens each card's members used on agy, from the runs' logs in `agyDir` (<state>/agy/<member>.log,
 * agy-member.mjs): { <code>: { input, output, cacheWrite, cacheRead, fresh, conversations } }. A run's `start` line names
 * its branch (hence its card, branchCodes' first), its `exit` line the conversation and agy's running totals for it
 * (each resume's are larger), so a conversation's largest exit is all of it. Output counts the thinking tokens, as
 * Claude's does. agy's own transcripts hold the same per call; the log is read since it names the branch.
 */
export function agyCardTokens(agyDir) {
  let files = [];
  try { files = fs.readdirSync(agyDir).filter(f => f.endsWith(".log")); } catch { return {}; }
  const convs = new Map();
  for (const f of files) {
    let branch = null;
    for (const l of lines(`${agyDir}/${f}`)) {
      if (l.event === "start") branch = l.branch ?? null;
      if (l.event !== "exit" || !l.conversation || !l.usage || !branch) continue;
      const u = l.usage, t = { input: u.input_tokens ?? 0, output: (u.output_tokens ?? 0) + (u.thinking_tokens ?? 0), cacheWrite: 0, cacheRead: u.cache_read_tokens ?? 0 };
      const had = convs.get(l.conversation);
      if (!had || t.input + t.output + t.cacheRead >= had.t.input + had.t.output + had.t.cacheRead) convs.set(l.conversation, { branch, t });
    }
  }
  const out = {};
  for (const { branch, t } of convs.values()) {
    const code = branchCodes(branch)[0];
    if (!code) continue;
    const c = (out[code] ??= { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, fresh: 0, conversations: 0 });
    c.input += t.input; c.output += t.output; c.cacheRead += t.cacheRead; c.fresh += t.input; c.conversations++;
  }
  return out;
}

/** Card stats (readStats) with each card's agy tokens (agyCardTokens) added: its tokens grow by them, and its cost is
 *  unknown (null), since Gemini has no price here (stats.mjs PRICES: never a guess). A card worked only on agy gets
 *  { tokens, cost: null }. `agy` keeps what was added. */
export function withAgy(stats, agy) {
  const out = { ...stats };
  for (const [code, a] of Object.entries(agy)) {
    const s = out[code], t = s?.tokens ?? { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, fresh: 0 };
    out[code] = { ...(s ?? { id: code }), tokens: { input: t.input + a.input, output: t.output + a.output, cacheWrite: t.cacheWrite + a.cacheWrite, cacheRead: t.cacheRead + a.cacheRead, fresh: t.fresh + a.fresh }, cost: null, agy: a };
  }
  return out;
}

/** The distinct replies (assistant lines with usage, by message id) in `lines`. */
const replyIds = (lines) => new Set(lines.filter(l => l.type === "assistant" && l.message?.usage && l.message.model && l.message.model !== "<synthetic>").map(l => l.message.id ?? l.uuid));

/**
 * The PM's cost in window `w` from transcript `lines` (pmLines): { usd, out, fresh, replies, sessions, partial, why? }.
 * A reply is counted once however many lines or files repeat it (a resumed session copies earlier lines). `oldest` is
 * the oldest line the folder still holds and `start` when the project began (its first commit): a window that starts
 * before the oldest line (or, for the first window, a project that began before it) may have lost transcripts, so it's
 * partial. `usd` is null when a reply's model isn't priced.
 */
export function pmCostIn(w, lines, { oldest, start }) {
  const from = w.from ?? start ?? null;
  const inside = lines.filter(l => inWindow(w, l.timestamp));
  const m = measure(inside, { from: from ?? 0, to: w.to });
  const lost = !oldest || !from || Date.parse(oldest) > Date.parse(from);
  // T461: its own turns (its sub-agents' replies left out), what woke it by trigger, and every prompt token read
  const wakes = Object.fromEntries(WAKES.map(k => [k, 0]));
  for (const l of inside) if (l.type === "wake" && l.wake in wakes) wakes[l.wake]++;
  const out = {
    usd: m.cost, out: m.tokens.output, fresh: m.tokens.fresh, in: m.tokens.input + m.tokens.cacheWrite + m.tokens.cacheRead,
    replies: replyIds(inside).size, turns: replyIds(inside.filter(l => !l.sidechain)).size, wakes,
    sessions: new Set(inside.filter(l => l.type === "assistant").map(l => l.session)).size, partial: lost,
  };
  if (lost) out.why = oldest ? `the oldest PM transcript line left is ${oldest}, after the window's start` : "no PM transcripts left";
  else if (m.cost === null) out.why = `a reply's model isn't priced (${Object.keys(m.models).filter(k => m.models[k].cost === null).join(", ")})`;
  return out;
}

/** The PM-cost bank's path in data folder `dataDir`. */
export const pmCostFile = (dataDir) => `${dataDir}/metrics/pm-cost.json`;

/**
 * The bank with every tagged window worked out again from `lines`: { v: 1, pricesAt, windows: { <version>: {from, to,
 * …pmCostIn, at} } }. Idempotent: a window already banked keeps its entry unless the new count has more replies (it
 * never shrinks as transcripts are deleted) or the same replies and its window moved. T461: an entry banked before
 * turns, wakes and `in` were counted is worked out again when its transcripts are all still there (as many replies);
 * when some are gone its turns are null (not recoverable) and it is left. Returns { bank, changed: [version] }.
 */
export function bankPmCost(bank, wins, lines, { start, now = new Date(), oldest: given } = {}) {
  // T631: agy's lines (`agy`) add to a window, never vouch it complete: how far back transcripts go is Claude's
  const ts = lines.filter(l => !l.agy).map(l => l.timestamp).filter(t => Number.isFinite(Date.parse(t ?? ""))).sort();
  const oldest = [given, ts[0]].filter(Boolean).sort()[0] ?? null;
  const next = { v: 1, pricesAt: bank?.pricesAt ?? PRICES_AT, windows: { ...(bank?.windows ?? {}) } };
  const changed = [];
  for (const w of wins) {
    const had = next.windows[w.version];
    const c = { from: w.from, to: w.to, ...pmCostIn(w, lines, { oldest, start }) };
    const same = had && had.from === c.from && had.to === c.to;
    const older = had && !("turns" in had);
    if (older && c.replies < had.replies) { next.windows[w.version] = { ...had, turns: null, wakes: null, in: null }; changed.push(w.version); continue; }
    if (had && !older && (c.replies < had.replies || (same && c.replies === had.replies && c.usd === had.usd))) continue;
    next.windows[w.version] = { ...c, at: now.toISOString() };
    changed.push(w.version);
  }
  if (changed.length) next.pricesAt = PRICES_AT;
  return { bank: next, changed };
}

/** The PM's transcript folder for project checkout `project`. */
export const pmDir = (project, root = process.env.RINGMASTER_CLAUDE_PROJECTS || os.homedir() + "/.claude/projects") => transcriptDir(project, root);

/** Where the PM's transcripts can be skipped from (ms): the earliest tagged window not yet banked's start (T461: or banked
 *  before turns were counted); -Infinity
 *  when that's the first window (it has no start), +Infinity when every window is banked. */
export const unbankedSince = (bank, wins) => {
  // a window banked before T461 (no `turns`) counts as not banked yet: its turns and wakes may still be read
  const w = wins.find(x => !bank?.windows?.[x.version] || !("turns" in bank.windows[x.version]));
  return !w ? Infinity : w.from ? Date.parse(w.from) : -Infinity;
};

/** Banks the PM's cost for project paths `p` (projectPaths) into its pm-cost.json; returns bankPmCost's result.
 *  Reads only the transcripts the windows not yet banked can need. `only`: bank just these versions' windows, afresh. */
export async function bankFor(p, { start, now, only } = {}) {
  const file = pmCostFile(p.data);
  let bank = readJson(file, null), wins = windows(readJson(p.data + "/releases.json", []));
  // `only` (T347): just those versions' windows, dropped first so they're worked out afresh; every other one is kept
  if (only) {
    wins = wins.filter(w => only.includes(w.version));
    if (bank?.windows) bank = { ...bank, windows: Object.fromEntries(Object.entries(bank.windows).filter(([v]) => !only.includes(v))) };
  }
  const since = unbankedSince(bank, wins);
  // T631: the PM's turns on Gemini (agy) too, beside Claude's. Only from `since` on, as Claude's files are skipped
  // before it: a window already banked is never worked out again from agy alone (release redate's `only` does that).
  // Whether a window lost transcripts stays Claude's call (its `oldest`): agy adds to a window, never vouches it complete.
  const { MACHINE } = await import("./paths.mjs");
  const claude = await pmLines(pmDir(p.project), { since });
  const agy = since === Infinity ? [] : agyPmLines(p.project, MACHINE.projects ?? []).lines.filter(l => Date.parse(l.timestamp ?? "") >= since);
  const r = bankPmCost(bank, wins, [...claude.lines, ...agy], { start, now, oldest: claude.oldest });
  if (r.changed.length || !fs.existsSync(file)) writeJson(file, r.bank);
  return r;
}

/* ---------------- what's kept, and since when ---------------- */

/** When each recording began on this harness (each merge's time): a window that starts before one can't fill what
 *  only it keeps. */
export const RECORDED_SINCE = {
  /** Send-backs on inbox lines (`back: true`, T72's review). */
  back: "2026-11-23T22:42:00.000Z",
  /** The events log's `answered` and `back` (T179). Its first such event, when there is one, is when it really began. */
  answered: "2026-11-25T19:22:20.000Z",
  /** PM-only closes (`ringmaster next close`, T72's merge): before it, a card closed without a merge can't be told
   *  from a merged one. */
  closes: "2026-11-23T22:38:18.000Z",
  /** The events log's incidents (T180). */
  incidents: "2026-11-25T19:46:19.000Z",
};

/** Where window `w` starts: its `from`, or for the first, the project's first commit (`start`); null if neither. */
const startOf = (w, src) => w.from ?? src.start ?? null;
/** True when window `w` starts at or after `since`: a recording begun then covers it whole. */
export const covers = (w, since, src) => {
  const a = startOf(w, src);
  return !!a && !!since && Date.parse(a) >= Date.parse(since);
};

const isCode = (x) => /^[A-Z]{1,4}\d+[a-z]?$/.test(String(x)) && !/^(D|F|Q)\d+$/.test(x) && !/^V\d+$/.test(x);
const isHash = (x) => /^[0-9a-f]{7,40}$/.test(String(x));
const kindOf = (text) => (/^\s*Breaking:/i.test(text) ? "breaking" : /^\s*Fix:/i.test(text) ? "fix" : "feature");
const isReleaseLine = (text) => /^\s*v\d+\.\d+\.\d+\b/.test(text);
/** Text with codes joined by "-" (D-T130, L-T112) blanked: they name no card. */
const undash = (text) => String(text ?? "").replace(/[A-Za-z0-9]-[A-Z]{1,4}\d+[a-z]?\b/g, " ");
const round = (n, d = 2) => (n === null || n === undefined ? null : Math.round(n * 10 ** d) / 10 ** d);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/* ---------------- the metrics, one window at a time ---------------- */

/**
 * Window `w`'s merged cards from Completed's `lines` ({ text, id?, hash? }): each item's own done line (its card
 * number, its code as the line's card, or its hash), else a line that names it ("V0" for "V0.6.0 review fixes (T132…)").
 * Release lines are left out. Returns [{ item, code, kind, line }]: `code` the card's code (null for a line that has
 * none), `kind` feature, fix or breaking (null when no line names the item).
 */
export function cardsOf(w, lines) {
  const own = (i, l) => l.id === i || doneCode(l.text) === i || (!!l.hash && isHash(i) && (l.hash.startsWith(i) || i.startsWith(l.hash)));
  const mentions = (i, l) => l.id === i || taskIds(l.text).includes(i);
  return w.items.map(item => {
    const l = lines.find(x => own(item, x)) ?? lines.find(x => mentions(item, x)) ?? null;
    const code = (l && doneCode(l.text)) ?? (isCode(item) ? item : null);
    return { item, code, kind: l ? kindOf(l.text) : null, line: l?.text ?? null };
  }).filter(c => !(c.line && isReleaseLine(c.line)));
}

/** A closed card can be listed under its Completed id or its task code. */
export function excludeClosed(taken = []) {
  const closed = new Set(taken.filter(t => t?.closed && t.id).map(t => t.id));
  return ({ item, code }) => !closed.has(item) && !closed.has(code);
}

/** Active minutes in `times` (ms): the gaps of 5 minutes or less summed, plus a minute per lone event (none other
 *  within 5 minutes). A lower bound: viewing between events isn't seen. */
export function activeMinutes(times) {
  const t = [...times].sort((a, b) => a - b), GAP = 5 * 60_000;
  let ms = 0;
  for (let i = 0; i < t.length; i++) {
    const before = i > 0 && t[i] - t[i - 1] <= GAP, after = i < t.length - 1 && t[i + 1] - t[i] <= GAP;
    if (before) ms += t[i] - t[i - 1];
    if (!before && !after) ms += 60_000;
  }
  return round(ms / 60_000, 1);
}
/** The designer's bell events that count as their time. "move" is only in rings from before T1061: past days keep their figures. */
export const ACTIVE_KINDS = ["answer", "next", "dismiss", "move", "edit", "cancel", "release-go"];

/** Decides ("D…") and looks ("L…") are the designer's answers; run items ("R-…") aren't. */
const answerKind = (id) => (/^D(\d|-)/.test(id) ? "decide" : /^L(\d|-)/.test(id) ? "look" : null);
/** A ledger entry is a merge decide when its rec or title says Merge (the plan's backfill rule). */
const isMergeEntry = (e) => /^merge\b/i.test(e.rec ?? "") || /^merge:/i.test(e.title ?? "");

/** Whether look `id` carried a branch, before the events log kept it: true when the look heads or merge heads name it
 *  (`src.lookBranches`), or its ID names a card merged on main ("L-T47" → T47); null when nothing says. */
export function lookBranch(id, src) {
  if (src.lookBranches?.has(id)) return true;
  const m = /^L-([A-Z]{1,4}\d+)([a-z])?/.exec(id);
  if (m && [m[1] + (m[2] ?? ""), m[1]].some(c => src.merges.some(x => x.codes.includes(c)))) return true;
  return null;
}

/** When the events log's answers and send-backs began: its first such event, else RECORDED_SINCE.answered. */
const eventsFrom = (src) => src.events.find(e => e.kind === "answered" || e.kind === "back")?.at ?? RECORDED_SINCE.answered;

/**
 * The send-backs as [{ at, code }]: before the events log, the inbox's `back: true` lines (since RECORDED_SINCE.back),
 * leaving out rebase notices (a `notice` line, or one reading "main moved"), each matched to its card by the member's last done line before it, else
 * the first code its text names (the plan's heuristic); from the log's start, its `back` events, with their `why` (T376;
 * null before it) and `notice` (the harness's rebase notice: a conflict round, not the PM's send-back).
 */
export function sendBacks(src) {
  const from = eventsFrom(src), out = [];
  const inbox = [...src.inbox].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  for (const l of inbox) {
    if (!l.back || l.kind !== "answer" || l.notice || !(l.at >= RECORDED_SINCE.back) || !(l.at < from) || /^\s*main moved\b/i.test(l.text ?? "")) continue;
    const done = inbox.filter(x => x.who === l.who && x.kind === "done" && x.at < l.at).at(-1);
    const code = (done && leadingId(done.text)) ?? taskIds(undash(l.text)).find(isCode) ?? null;
    out.push({ at: l.at, code });
  }
  for (const e of src.events) if (e.kind === "back" && e.at >= from) out.push({ at: e.at, code: e.code ?? null, why: e.why ?? null, ...(Array.isArray(e.classes) ? { classes: e.classes } : {}), ...(e.notice ? { notice: e.notice } : {}) });
  return out;
}

/** The ledger entry `e` placed in window `w`: true, false, or null when it can't be told. An entry with no time (no
 *  bell line for its ID) lies within its day, and within its section's nearest timed entries before and after it
 *  (`e.after`, `e.before`: a section's entries are appended as they're answered); null when that span straddles the
 *  window's edge. */
export function placed(w, e, src) {
  if (e.at) return inWindow(w, e.at);
  let a = new Date(`${e.date}T00:00:00`).getTime(), b = a + 86_400_000;
  if (e.after) a = Math.max(a, Date.parse(e.after));
  if (e.before) b = Math.min(b, Date.parse(e.before));
  const from = startOf(w, src), lo = from ? Date.parse(from) : -Infinity, hi = Date.parse(w.to);
  if (a >= lo && b <= hi) return true;
  if (b <= lo || a > hi) return false;
  return null;
}

/** The ledger's answered entries in file order ({ id, date, title, answer, rec?, bucket? }), each with its time from
 *  the bell's newest answer line for its ID (`at`), and an untimed one with its section's nearest timed neighbours
 *  (`after`, `before`). A backfilled "answer unknown" isn't an answer, nor is a look's notes ("[look]", T195). */
export function ledgerEntries(sections, bell) {
  const at = new Map();
  for (const l of bell) if (l.kind === "answer" && l.id && l.at) at.set(l.id, l.at);
  const out = [];
  for (const s of sections) {
    const es = s.entries.filter(e => !String(e.answer).startsWith("answer unknown") && !e.look).map(e => ({ ...e, ...(at.has(e.id) ? { at: at.get(e.id) } : {}) }));
    es.forEach((e, i) => {
      if (e.at) return out.push(e);
      const after = es.slice(0, i).reverse().find(x => x.at)?.at, before = es.slice(i + 1).find(x => x.at)?.at;
      out.push({ ...e, ...(after ? { after } : {}), ...(before ? { before } : {}) });
    });
  }
  return out;
}

/** A repair counts as a breakage when the card its `fixes` names merged at most this many days before it (T375). */
export const BREAK_DAYS = 14;

/** When card `code` merged (ms): its merge on main, else (an upper bound) the tag of the release that lists it; null if
 *  neither is known. */
function mergedAt(code, src) {
  const m = src.merges.find(x => x.codes.includes(code));
  if (m) return Date.parse(m.at);
  const r = windows(src.releases).find(w => w.items.includes(code));
  return r ? Date.parse(r.to) : null;
}

/** Whether repair event `r` is a breakage (T375): its `fixes` names a card merged within BREAK_DAYS before the repair (its
 *  own merge, else its `at`). "old", none, a card not found or merged earlier: false, an old fix shown apart. */
export function isBreak(r, src) {
  if (!r.fixes || r.fixes === "old") return false;
  const fixed = mergedAt(r.fixes, src), own = (r.code && src.merges.find(x => x.codes.includes(r.code))?.at) || r.at;
  const at = Date.parse(own ?? "");
  return fixed !== null && Number.isFinite(at) && fixed <= at && at - fixed <= BREAK_DAYS * 86_400_000;
}

/** A heavy run's exit that ran the check and failed (T376): not 0, nor lost or not run (75, 76, 126, 127), stopped at its
 *  limit (124) or stopped (128 and up). */
export const isRed = (code) => Number.isInteger(code) && code !== 0 && ![75, 76, 124, 126, 127].includes(code) && code < 128;

/** heavy's `runs` (T376 lines, with a tree), each marked `rerunPass` when it went green on the same content and command
 *  right after a red. Oldest first. */
export function markRerunPasses(runs) {
  const last = new Map();
  return [...(runs ?? [])].filter(r => r?.at).sort((a, b) => String(a.at).localeCompare(String(b.at))).map(r => {
    if (!r.tree || !Number.isInteger(r.code)) return r;
    const key = `${r.tree}\u0000${r.cmd}`, before = last.get(key);
    if (r.code === 0 || isRed(r.code)) last.set(key, r.code === 0 ? "green" : "red");
    return r.code === 0 && before === "red" ? { ...r, rerunPass: true } : r;
  });
}

/** Window `w`'s check time for its merged cards `codes` (T376) from heavy's `runs`: { runs, red, rerunPasses, runMin,
 *  waitMin }, from the runs whose `card` is one of them, up to the window's end (a card's checks run before its merge). */
export function checksOf(w, runs, codes) {
  const mine = markRerunPasses(runs).filter(r => r.card && codes.has(r.card) && Date.parse(r.at) <= Date.parse(w.to));
  const min = (k) => round(mine.reduce((n, r) => n + (Number.isFinite(r[k]) ? r[k] : 0), 0) / 60, 1);
  return { runs: mine.length, red: mine.filter(r => isRed(r.code)).length, rerunPasses: mine.filter(r => r.rerunPass).length,
    runMin: min("runSecs"), waitMin: min("waitSecs") };
}

/** The first `at` among `xs` matching `ok`, or null: when a recording began. */
const firstAt = (xs, ok) => (xs ?? []).filter(x => x?.at && ok(x)).map(x => x.at).sort()[0] ?? null;

/* ---------------- ask to main and follow-ups (T607, D-effqM) ---------------- */

/** Minutes of `spans` ([[a, b]] ms) inside [from, to), overlaps counted once. */
export function spanMinutes(spans, from, to) {
  const cut = spans.map(([a, b]) => [Math.max(a, from), Math.min(b, to)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  let ms = 0, end = -Infinity;
  for (const [a, b] of cut) { if (b <= end) continue; ms += b - Math.max(a, end); end = b; }
  return ms / 60_000;
}

/**
 * Card `code`'s spans on the designer or a release (T607), [[a, b]] ms: a `held` event on either until its next held,
 * its next queue-state other than blocked, or its started (held under the code it was queued as, when taken `--as`); and each decide or look on it, asked to answered.
 */
export function heldSpans(code, events) {
  const spans = [];
  // taken under another code (`take --as`), its holds were logged under the one it was queued as: `was` on started
  const was = events.find(e => e?.kind === "started" && e.code === code && e.was)?.was;
  const mine = events.filter(e => (e?.code === code || (was && e?.code === was && e.kind !== "started")) && ["held", "queue-state", "started"].includes(e.kind)).map(e => ({ e, t: Date.parse(e.at) })).filter(x => Number.isFinite(x.t)).sort((a, b) => a.t - b.t);
  let open = null;
  for (const { e, t } of mine) {
    if (open !== null && (e.kind !== "queue-state" || e.state !== "blocked")) { spans.push([open, t]); open = null; }
    if (e.kind === "held" && (e.on === "designer" || e.on === "release")) open = t;
  }
  if (open !== null) spans.push([open, Infinity]);
  for (const e of events) {
    if (e?.kind !== "answered" || !answerKind(e.id ?? "")) continue;
    if ((e.code ?? /^[DL]-([A-Z]{1,4}\d+)/.exec(e.id)?.[1]) !== code) continue;
    const a = Date.parse(e.asked ?? ""), b = Date.parse(e.answered ?? e.at ?? "");
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) spans.push([a, b]);
  }
  return spans;
}

/**
 * One merged card's ask to main (T607) in minutes, its holds on the designer or a release left out of each part:
 * { queue (queued to taken), building (taken to the member's first done), landing (done to its merge on main), total },
 * or null when an event is missing (no started with its `queued`, no done line after it, no merge) or they're out of
 * order. `merge` is the card's merge ({ at }), `inbox` the members' lines.
 */
export function askOf(code, { events, inbox, merge }) {
  const started = events.find(e => e?.kind === "started" && e.code === code && e.queued);
  const q = Date.parse(started?.queued ?? ""), t = Date.parse(started?.at ?? ""), m = Date.parse(merge?.at ?? "");
  if (![q, t, m].every(Number.isFinite)) return null;
  const done = inbox.filter(l => l?.kind === "done" && Date.parse(l.at) >= t && (l.branch ? branchCodes(l.branch).includes(code) : leadingId(l.text) === code))
    .map(l => Date.parse(l.at)).sort((a, b) => a - b)[0];
  if (!Number.isFinite(done) || !(q <= t && t <= done && done <= m)) return null;
  const spans = heldSpans(code, events);
  const part = (a, b) => Math.max(0, (b - a) / 60_000 - spanMinutes(spans, a, b));
  const queue = part(q, t), building = part(t, done), landing = part(done, m);
  return { queue, building, landing, total: queue + building + landing };
}

/**
 * Window `w`'s ask to main and follow-up share (T607) over its merged card `codes`, from the events log (recorded
 * since the first started carrying `queued`; a window before it gives null for both). Each is null and named in
 * `partial` when any of the window's cards lacks an event (snapshot()'s rule: a median of the rest would be a guess):
 *   askToMain: { medianMin, queueMin, buildingMin, landingMin, of }   each its own median over the cards, minutes, so
 *     the parts needn't add up to the total
 *   followUps: { share, count, of }   count: cards queued with --from (from another card's review)
 * `mergeOf(code)` gives a card's merge on main. Returns { askToMain, followUps, partial: [field names] }.
 */
export function askAndFollowUps(w, src, codes, mergeOf) {
  codes = [...codes];
  const since = firstAt(src.events, e => e.kind === "started" && !!e.queued);
  if (!covers(w, since, src)) return { askToMain: null, followUps: null, partial: ["askToMain", "followUps"] };
  const asks = [], askMissing = [], starts = [], startMissing = [];
  for (const code of codes) {
    const a = askOf(code, { events: src.events, inbox: src.inbox ?? [], merge: mergeOf(code) });
    if (a) asks.push(a); else askMissing.push(code);
    const s = src.events.find(e => e?.kind === "started" && e.code === code && e.queued);
    if (s) starts.push(s); else startMissing.push(code);
  }
  const med = (k) => round(median(asks.map(a => a[k])), 1);
  const askToMain = asks.length && !askMissing.length ? { medianMin: med("total"), queueMin: med("queue"), buildingMin: med("building"), landingMin: med("landing"), of: asks.length } : null;
  const count = starts.filter(s => s.from).length;
  const followUps = starts.length && !startMissing.length ? { share: round(count / starts.length), count, of: starts.length } : null;
  const partial = [...(!askToMain ? ["askToMain"] : []), ...(!followUps ? ["followUps"] : [])];
  // a window with no merged cards has nothing to give and nothing missing
  return codes.length ? { askToMain, followUps, partial } : { askToMain: null, followUps: null, partial: [] };
}

/**
 * Window `w`'s snapshot (the plan's shape, v 3: T461 adds perCard.pmTurns, perCard.tokens, perCard.wakes and
 * cardsPerDay, the cards merged in the 7 days up to the window's end over those days) from the sources `src`:
 *   { releases, lines, bell, ledger, inbox, events, stats, merges, pmCost, start, bellStart, runs, suite, testScript, fast }
 * (sourcesFor reads them for a project). `partial` names each field left null because the data can't fill it.
 */
export function snapshot(w, src) {
  const partial = [];
  const fill = (field, ok, value) => { if (ok && value !== null && value !== undefined) return value; partial.push(field); return null; };
  // a card closed without a merge (`next close`, PM-only work) isn't a merged card; before closes were kept, the
  // window's cards can't be told apart, so every count over them is partial
  const include = excludeClosed(src.taken ?? []);
  const cards = cardsOf(w, src.lines).filter(include);
  const codes = new Set(cards.map(c => c.code).filter(Boolean));
  const known = covers(w, RECORDED_SINCE.closes, src);
  const n = cards.length;
  const merged = fill("cards.merged", known, n);

  // cards
  const kinds = known && cards.every(c => c.kind);
  const feature = fill("cards.feature", kinds, cards.filter(c => c.kind && c.kind !== "fix").length);
  const fix = fill("cards.fix", kinds, cards.filter(c => c.kind === "fix").length);
  const backs = sendBacks(src).filter(b => b.code && Date.parse(b.at) <= Date.parse(w.to));
  const firstPass = fill("cards.firstPass", known && n > 0 && covers(w, RECORDED_SINCE.back, src) && cards.every(c => c.code),
    round(cards.filter(c => !backs.some(b => b.code === c.code && !b.notice)).length / n));
  const mergeOf = (code) => src.merges.find(m => m.codes.includes(code) && Date.parse(m.at) <= Date.parse(w.to));
  const ms = cards.map(c => c.code && mergeOf(c.code));
  const sizes = [...new Map(ms.filter(Boolean).map(m => [m.hash, m.size])).values()];
  const sizeMedian = fill("cards.sizeMedian", known && n > 0 && ms.every(Boolean), median(sizes));

  // you
  const bellOk = covers(w, src.bellStart, src);
  const last = new Map();
  for (const b of src.bell) if (b.kind === "answer" && b.id && answerKind(b.id) && inWindow(w, b.at)) last.set(b.id, b);
  const answers = [...last.values()];
  const answered = fill("you.answered", bellOk, answers.length);
  const decides = fill("you.decides", bellOk, answers.filter(a => answerKind(a.id) === "decide").length);
  const looks = fill("you.looks", bellOk, answers.filter(a => answerKind(a.id) === "look").length);
  const ledgerById = new Map(src.ledger.map(e => [e.id, e]));
  let needs = 0, unknown = false;
  for (const a of answers) {
    const ev = src.events.filter(e => e.kind === "answered" && e.id === a.id && inWindow(w, e.at)).at(-1);
    if (ev) { if (ev.merge && ev.approved === false) needs++; continue; }
    // the plan's rule on both sides of the events log: a look counts only when it carried a branch
    if (answerKind(a.id) === "look") {
      if (lookApproves(a.text)) continue;
      const b = lookBranch(a.id, src);
      if (b === null) unknown = true; else if (b) needs++;
      continue;
    }
    const e = ledgerById.get(a.id);
    if (!e) { unknown = true; continue; }
    if (isMergeEntry(e) && !approves(a.text, { rec: e.rec })) needs++;
  }
  const needsWork = fill("you.needsWork", bellOk && !unknown, needs);
  const runAnswers = new Map();
  for (const b of src.bell) if (b.kind === "answer" && /^R-/.test(b.id ?? "") && inWindow(w, b.at)) runAnswers.set(b.id, b);
  const runItems = fill("you.runItems", bellOk, runAnswers.size);
  const minutes = fill("you.minutes", bellOk, activeMinutes(src.bell.filter(b => ACTIVE_KINDS.includes(b.kind) && inWindow(w, b.at)).map(b => Date.parse(b.at))));
  const asked = src.events.filter(e => e.kind === "answered" && answerKind(e.id ?? "") && inWindow(w, e.answered ?? e.at));
  const waits = asked.map(e => (Date.parse(e.answered ?? e.at) - Date.parse(e.asked ?? "")) / 60_000);
  // a covered window with no answers has no median to give, and nothing missing; an answer with no `asked` leaves it
  // partial (a median of the rest would be a guess)
  const answerMedianMin = covers(w, eventsFrom(src), src) && !asked.length && !answers.length ? null
    : fill("you.answerMedianMin", covers(w, eventsFrom(src), src) && asked.length > 0 && waits.every(Number.isFinite), round(median(waits.filter(Number.isFinite)), 1));
  // approval to main (T605): an approved merge's wait from the designer's go on the board (answered) to its landing on
  // main (cleared: `ringmaster merge` answers it once landed), placed by the landing; recorded since the log kept cleared.
  // A go with no board answer (the PM typed it: answered fell back to cleared) isn't a wait on the designer's go
  const goes = src.events.filter(e => e.kind === "answered" && e.merge && e.approved === true && answerKind(e.id ?? "") && inWindow(w, e.cleared ?? e.answered ?? e.at) && !(e.cleared && e.cleared === e.answered));
  const toMain = goes.map(e => (Date.parse(e.cleared ?? "") - Date.parse(e.answered ?? "")) / 60_000);
  const goesOk = covers(w, firstAt(src.events, e => e.kind === "answered" && !!e.cleared), src);
  const approvalToMainMin = goesOk && !goes.length ? null
    : fill("you.approvalToMainMin", goesOk && goes.length > 0 && toMain.every(Number.isFinite), round(median(toMain.filter(Number.isFinite)), 1));

  // ledger
  const split = { merge: { with: 0, against: 0, own: 0 }, choice: { with: 0, against: 0, own: 0 } }, lost = { merge: false, choice: false };
  for (const e of src.ledger) {
    const k = isMergeEntry(e) ? "merge" : "choice", at = placed(w, e, src);
    if (at === false) continue;
    if (at === null || !(e.bucket in split[k])) { lost[k] = true; continue; }
    split[k][e.bucket]++;
  }
  const ledger = { merge: fill("ledger.merge", !lost.merge, split.merge), choice: fill("ledger.choice", !lost.choice, split.choice) };

  // breakages: repairs keyed by their card's code (a backfilled event's time is its merge's), incidents by time
  const repairs = src.events.filter(e => e.kind === "repair" && (e.code ? codes.has(e.code) : inWindow(w, e.at)));
  const unlogged = cards.filter(c => c.kind === "fix" && !repairs.some(r => r.code === c.code));
  const incidentsOk = covers(w, RECORDED_SINCE.incidents, src);
  const incidents = src.events.filter(e => e.kind === "incident" && inWindow(w, e.at));
  // a repair is a breakage only when it fixes a card merged in the BREAK_DAYS before (T375); the rest are old fixes
  const breakages = {};
  for (const area of AREAS) {
    const rs = repairs.filter(r => r.area === area), is = incidents.filter(i => i.area === area);
    const breaks = rs.filter(r => isBreak(r, src));
    breakages[area] = {
      repairs: fill(`breakages.${area}.repairs`, !unlogged.length, rs.length),
      breaks: fill(`breakages.${area}.breaks`, !unlogged.length, breaks.length),
      oldFixes: fill(`breakages.${area}.oldFixes`, !unlogged.length, rs.length - breaks.length),
      incidents: fill(`breakages.${area}.incidents`, incidentsOk, is.length),
      items: [...rs.map(r => (!r.fixes ? String(r.code) : `${r.code} fixes ${r.fixes}${breaks.includes(r) || r.fixes === "old" ? "" : " (old)"}`)), ...(incidentsOk ? is.map(i => i.what) : [])],
    };
  }
  const incidentsByType = fill("incidents", incidentsOk, Object.fromEntries(INCIDENT_TYPES.map(t => [t, incidents.filter(i => incidentType(i) === t).length])));

  // refusals (T376): the stop check's and the tool check's, by role and rule, from the first one logged
  const refusalsOk = covers(w, firstAt(src.events, e => e.kind === "refused"), src);
  const byRole = (role) => {
    const es = src.events.filter(e => e.kind === "refused" && e.role === role && inWindow(w, e.at)), byRule = {};
    for (const e of es) byRule[e.rule] = (byRule[e.rule] ?? 0) + 1;
    return { total: es.length, byRule };
  };
  const refusals = { pm: fill("refusals.pm", refusalsOk, byRole("pm")), member: fill("refusals.member", refusalsOk, byRole("member")) };

  // send-backs by why (T376) for the window's merged cards: a back before --why (or on the inbox) is unknown
  // rounds, not only the PM's send-backs: the harness's rebase notices (`notice`, why conflict) count here too, so
  // perCard.sendBacks is rounds per merged card (firstPass still leaves the notices out)
  const sendBacksByWhy = {};
  const sendBacksByClass = {};
  for (const b of backs) if (codes.has(b.code)) {
    sendBacksByWhy[b.why ?? "unknown"] = (sendBacksByWhy[b.why ?? "unknown"] ?? 0) + 1;
    if (b.why !== "review") continue;
    // One count per distinct class on a review round. Never infer a finding from its text.
    const classes = REVIEW_CLASSES.filter(c => b.classes?.includes(c));
    for (const c of classes.length ? classes : ["unknown"]) sendBacksByClass[c] = (sendBacksByClass[c] ?? 0) + 1;
  }
  const backCount = fill("sendBacks", known && covers(w, RECORDED_SINCE.back, src), Object.values(sendBacksByWhy).reduce((a, b) => a + b, 0));

  // check time (T376): heavy's runs carrying their card, from the first such line
  const checksOk = known && covers(w, firstAt(src.runs, r => "card" in r), src);
  const checks = fill("checks", checksOk, checksOf(w, src.runs, codes));

  // card time and sessions (T376): agents.jsonl's slot-task (a card's start) and slot-exit-undone, from its first slot-task
  const agents = src.agents ?? [];
  const agentsOk = covers(w, firstAt(agents, a => a.event === "slot-task"), src);
  const hours = [];
  for (const c of cards) {
    const m = c.code && mergeOf(c.code), t = c.code && firstAt(agents, a => a.event === "slot-task" && branchCodes(a.branch)[0] === c.code);
    if (m && t && Date.parse(t) <= Date.parse(m.at)) hours.push((Date.parse(m.at) - Date.parse(t)) / 3_600_000);
  }
  const cardTime = fill("cardTime", known && agentsOk && hours.length > 0, { medianHours: round(median(hours), 1), of: hours.length });
  const undone = fill("sessions.undone", agentsOk, agents.filter(a => a.event === "slot-exit-undone" && inWindow(w, a.at)).length);

  // status questions (T376, D-T375b): the asker's question events, from the first one
  const qs = src.events.filter(e => e.kind === "question" && inWindow(w, e.at));
  const questionsOk = covers(w, firstAt(src.events, e => e.kind === "question"), src);
  const questions = fill("questions", questionsOk, { tagged: qs.length, status: qs.filter(e => e.status === true).length });
  // what happened to each alarm (T376, D-T375b): the watchdog's alarm-end events, from the first one, by type, with the
  // waved-off (not-now) share
  const ae = src.events.filter(e => e.kind === "alarm-end" && inWindow(w, e.at));
  const alarmsOk = covers(w, firstAt(src.events, e => e.kind === "alarm-end"), src);
  const alarmTypes = [...new Set(ae.map(e => e.type ?? "unknown"))].sort();
  const alarms = fill("alarms", alarmsOk, Object.fromEntries(alarmTypes.map(t => {
    const of = ae.filter(e => (e.type ?? "unknown") === t), count = (o) => of.filter(e => e.outcome === o).length;
    return [t, { ended: of.length, notNow: count("not-now"), cleared: count("cleared"), acted: count("acted"), wavedOff: round(count("not-now") / of.length) }];
  })));

  // cost
  const bank = src.pmCost?.windows?.[w.version];
  const pm = fill("cost.pm", bank && !bank.partial && bank.usd !== null, bank ? { usd: round(bank.usd), out: bank.out, fresh: bank.fresh } : null);
  const st = cards.map(c => c.code && src.stats[c.code]);
  const members = fill("cost.members", known && n > 0 && st.every(s => s && s.cost !== null && s.cost !== undefined),
    { usd: round(st.reduce((n, s) => n + (s?.cost ?? 0), 0)), out: st.reduce((n, s) => n + (s?.tokens?.output ?? 0), 0), fresh: st.reduce((n, s) => n + (s?.tokens?.fresh ?? 0), 0) });
  // tokens (T461): `in` every prompt token read (input, cache write, cache read), `out` the output; the PM's from the
  // bank (banked since T461, or worked out again while its transcripts last), the members' from each card's stats
  const pmBanked = bank && !bank.partial && Number.isFinite(bank.in);
  const memberIn = st.every(s => s?.tokens) ? st.reduce((n, s) => n + (s.tokens.input ?? 0) + (s.tokens.cacheWrite ?? 0) + (s.tokens.cacheRead ?? 0), 0) : null;
  const memberOut = st.every(s => s?.tokens) ? st.reduce((n, s) => n + (s.tokens.output ?? 0), 0) : null;

  // per merged card
  const per = (field, ...xs) => fill(`perCard.${field}`, known && n > 0 && xs.every(x => x !== null), n > 0 ? round(xs.reduce((a, b) => a + b, 0) / n) : null);
  const b = breakages;
  const perCard = {
    usd: per("usd", pm?.usd ?? null, members?.usd ?? null),
    minutes: per("minutes", minutes),
    // v 2: a repair counts only as a breakage (isBreak), incidents as before
    // T652: the project's own code's (a game's) counts with the other two
    breakages: per("breakages", ...AREAS.flatMap(a => [b[a].breaks, b[a].incidents])),
    answered: per("answered", answered),
    refusals: per("refusals", refusals.pm?.total ?? null, refusals.member?.total ?? null),
    sendBacks: per("sendBacks", backCount),
    checkMin: per("checkMin", checks?.runMin ?? null),
    redRuns: per("redRuns", checks?.red ?? null),
    rerunPasses: per("rerunPasses", checks?.rerunPasses ?? null),
    pmReplies: per("pmReplies", bank && !bank.partial ? bank.replies ?? null : null),
    // v 3 (T461): the PM's own turns (its sub-agents' left out), tokens split PM / members, wakes by trigger
    pmTurns: per("pmTurns", pmBanked && Number.isFinite(bank.turns) ? bank.turns : null),
    tokens: fill("perCard.tokens", known && n > 0 && pmBanked && memberIn !== null, n > 0 && pmBanked && memberIn !== null ? {
      total: round((bank.in + bank.out + memberIn + memberOut) / n),
      pm: { in: round(bank.in / n), out: round(bank.out / n) },
      members: { in: round(memberIn / n), out: round(memberOut / n) },
    } : null),
    wakes: fill("perCard.wakes", known && n > 0 && pmBanked && bank.wakes, n > 0 && pmBanked && bank.wakes ? Object.fromEntries(WAKES.map(k => [k, round((bank.wakes[k] ?? 0) / n)])) : null),
    undone: per("undone", undone),
    statusQuestions: per("statusQuestions", questions?.status ?? null),
  };

  // per category (T213): each card's from taken.json (a repair's own first), counted as the fields above are, and left
  // null where they are
  const catOf = new Map((src.taken ?? []).filter(t => t?.id && t.category).map(t => [t.id, t.category]));
  const cat = (code) => (code && catOf.get(code)) || UNCATEGORISED;
  // an answer or a bell event's card: its code, else the code a decide or look id carries ("D-T3m", "L-T4"), else its id
  const cardOf = (b) => b.code ?? /^[DL]-([A-Z]{1,4}\d+)/.exec(b.id ?? "")?.[1] ?? (isCode(b.id ?? "") ? b.id : null);
  const names = [...new Set([...CATEGORIES, ...(src.categories ?? [])].map(c => c.name).concat([...catOf.values(), UNCATEGORISED]))];
  const ok = { merged: known, answered: bellOk, minutes: bellOk, repairs: !unlogged.length };
  for (const [k, v] of Object.entries(ok)) if (!v) partial.push(`categories.${k}`);
  const active = src.bell.filter(b => ACTIVE_KINDS.includes(b.kind) && inWindow(w, b.at));
  const categories = Object.fromEntries(names.map(name => [name, {
    merged: ok.merged ? cards.filter(c => cat(c.code) === name).length : null,
    answered: ok.answered ? answers.filter(a => cat(cardOf(a)) === name).length : null,
    minutes: ok.minutes ? activeMinutes(active.filter(b => cat(cardOf(b)) === name).map(b => Date.parse(b.at))) : null,
    repairs: ok.repairs ? repairs.filter(r => (r.category ?? cat(r.code)) === name).length : null,
  }]));

  // cards per day (T461 send-back): the cards merged on main in the 7 days up to the window's end (a merge's codes, a
  // closed card's left out) over those days, or over the days since the project began when it's younger (a day at
  // least): a release tagged hours after the last no longer reads as 30 cards a day
  const to = Date.parse(w.to), from = Math.max(to - 7 * 86_400_000, src.start ? Date.parse(src.start) : -Infinity);
  const lately = new Set(src.merges.filter(m => { const t = Date.parse(m.at); return t > from && t <= to; }).flatMap(m => m.codes ?? []).filter(code => include({ code })));
  const cardsPerDay = round(lately.size / Math.max(1, (to - from) / 86_400_000));

  // ask to main and follow-ups (T607, D-effqM)
  const af = askAndFollowUps(w, src, codes, mergeOf);
  partial.push(...af.partial);

  return withSuite({
    v: 3, version: w.version, from: w.from, to: w.to, partial,
    cards: { merged, feature, fix, firstPass, sizeMedian }, cardsPerDay,
    askToMain: af.askToMain, followUps: af.followUps,
    you: { answered, decides, looks, needsWork, minutes, answerMedianMin, approvalToMainMin, runItems },
    ledger, breakages, incidents: incidentsByType,
    refusals, sendBacks: backCount === null ? null : sendBacksByWhy,
    sendBacksByClass: backCount === null ? null : sendBacksByClass, checks, cardTime, sessions: { undone },
    questions, alarms,
    cost: { pm, members },
    perCard,
    categories,
  }, suiteOf(w, src.runs, src.suite, src.testScript, src.fast));
}

/* ---------------- the whole suite's time on the PC (T340) ---------------- */

/** `cmd` without what wraps it: a leading "-- ", "sh -c " or "bash -c " (the harness's suite on main books
 *  `sh -c <suite>`, core/suite.mjs), "env K=V" or a bare "K=V", in any order and repeated. */
export const unwrapCmd = (cmd) => {
  let c = String(cmd ?? "").trim(), was;
  do {
    was = c;
    c = c.replace(/^--\s+/, "").replace(/^(ba)?sh\s+-c\s+/, "").replace(/^env\s+(?=[A-Za-z_]\w*=)/, "").replace(/^[A-Za-z_]\w*=\S*\s+/, "").trim();
  } while (c !== was);
  return c;
};

/** True when heavy-times.jsonl's `cmd` runs the whole suite: once unwrapped (unwrapCmd), the config's `suite` ("pnpm
 *  test") exactly as written, the landing queue's whole run (T533: the config's `fastChecks` then its suite, `<fast> &&
 *  <suite>`, as core/suite.mjs wholeCmd books it), or the package's test script `script` ("vitest run") run bare: as
 *  is, or through npx, pnpm exec or pnpm. Anything more is not: file args or flags (a targeted run), "&&", ";" (an
 *  install's time in it) or a pipe (the recorded exit is the pipe's last command's). */
export function isWholeSuite(cmd, suite, script, fast = "") {
  const c = unwrapCmd(cmd);
  if (!c) return false;
  const f = String(fast ?? "").trim();
  if (suite && (c === suite || (f && !suite.includes(f) && c === `${f} && ${suite}`))) return true;
  if (/&&|\|\||[|;]/.test(c)) return false;
  const whole = [suite, ...(script ? [script, `npx ${script}`, `pnpm exec ${script}`, `pnpm ${script}`] : [])].filter(Boolean);
  return whole.includes(c);
}

/** Window `w`'s whole-suite runs that passed on the PC, from heavy's times (`runs`, <state>/heavy-times.jsonl): { avgSecs,
 *  runs }, avgSecs the mean of their secs to one place, null with none. */
export function suiteOf(w, runs, suite, script, fast) {
  const ok = (runs ?? []).filter(r => r?.kind === "suite" && r.code === 0 && r.machine === "pc" && isWholeSuite(r.cmd, suite, script, fast)
    && Number.isFinite(r.secs) && inWindow(w, r.at));
  return { avgSecs: ok.length ? round(ok.reduce((n, r) => n + r.secs, 0) / ok.length, 1) : null, runs: ok.length };
}

/** Snapshot `s` with its `suite` set to `suite` (suiteOf) and nothing else changed but `partial`'s suite entry: named
 *  when avgSecs is null, else gone. */
export function withSuite(s, suite) {
  const partial = s.partial.filter(p => p !== "suite" && !p.startsWith("suite."));
  if (suite.avgSecs === null) partial.push("suite.avgSecs");
  return { ...s, partial, suite };
}

/** Backfill's change to snapshot `s` (window `w`, written before): its suite from heavy's times in `src` (runs, suite),
 *  every other field as it was. */
export const fillSuite = (s, w, src) => withSuite(s, suiteOf(w, src.runs, src.suite, src.testScript, src.fast));

/** A snapshot's suite line for `metrics show`: "average test run: 4.2 min over 12 passing whole-suite runs on the PC". */
export function suiteLine(s) {
  const r = s.suite;
  if (!r) return "average test run: not in this snapshot (ringmaster metrics backfill fills it)";
  if (r.avgSecs === null) return "average test run: not recorded yet (no passing whole-suite run on the PC in the window)";
  return `average test run: ${round(r.avgSecs / 60, 1).toFixed(1)} min over ${r.runs} passing whole-suite run${r.runs === 1 ? "" : "s"} on the PC`;
}

/** A snapshot's per-category rows for `metrics show` (T213): "fix: 1 merged, 1 answers, 1 min, 1 repairs", one per
 *  category with anything in it; none from a snapshot before categories. */
export function categoryRows(s) {
  const n = (x) => (x === null || x === undefined ? "null" : x);
  return Object.entries(s.categories ?? {}).filter(([, c]) => Object.values(c).some(x => x !== null && x !== undefined && x !== 0))
    .map(([name, c]) => `${name}: ${n(c.merged)} merged, ${n(c.answered)} answers, ${n(c.minutes)} min, ${n(c.repairs)} repairs`);
}

/** The areas a snapshot's breakages show (T652): harness and board always, project only when it has a repair, an
 *  incident or an item (a project with no fixes of its own, or a snapshot from before it, shows none). */
export const shownAreas = (b) => AREAS.filter(a => a !== "project" || !!(b?.[a] && (b[a].repairs || b[a].incidents || b[a].items?.length)));

/** A v 2 snapshot's T376 rows for `metrics show`: refusals, send-backs by why, check time, card time, sessions,
 *  breakages and incidents by type. None from an older one. */
export function t376Rows(s) {
  if ((s.v ?? 1) < 2) return [];
  const n = (x) => (x === null || x === undefined ? "n/a" : x);
  const rules = (r) => (r ? `${r.total}${r.total ? ` (${Object.entries(r.byRule).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}` : "n/a");
  const counts = values => values ? Object.entries(values).map(([k, v]) => `${k} ${v}`).join(", ") || "none" : "n/a";
  const pc = s.perCard ?? {}, c = s.checks, b = s.breakages;
  return [
    `refusals: PM ${rules(s.refusals?.pm)}; members ${rules(s.refusals?.member)}; ${n(pc.refusals)}/card`,
    `send-backs: ${counts(s.sendBacks)}; ${n(pc.sendBacks)}/card`,
    `review send-backs by class: ${counts(s.sendBacksByClass)}`,
    `checks: ${c ? `${c.runs} runs, ${c.red} red, ${c.rerunPasses} rerun-passes, ${c.runMin} min running, ${c.waitMin} min waiting` : "n/a"}; ${n(pc.checkMin)} min/card`,
    `card time: ${s.cardTime ? `median ${s.cardTime.medianHours} h over ${s.cardTime.of} cards` : "n/a"}`,
    `run items: ${n(s.you?.runItems)}; PM replies ${n(pc.pmReplies)}/card; sessions ended with no done ${n(s.sessions?.undone)}`,
    `breakages: ${shownAreas(b).map(a => `${a} ${n(b?.[a]?.breaks)}`).join(", ")}; old fixes apart: ${shownAreas(b).map(a => `${a} ${n(b?.[a]?.oldFixes)}`).join(", ")}`,
    `incidents: ${s.incidents ? Object.entries(s.incidents).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(", ") || "none" : "n/a"}`,
    `status questions: ${s.questions ? `${s.questions.status} of ${s.questions.tagged}` : "n/a"}; ${n(pc.statusQuestions)}/card`,
    `alarms waved off: ${s.alarms ? Object.entries(s.alarms).map(([k, a]) => `${k} ${Math.round(a.wavedOff * 100)}% of ${a.ended}`).join(", ") || "none ended" : "n/a"}`,
  ];
}

/* ---------------- the past fix lines' repair events ---------------- */

/** A merge's files on the board side (board/, core/board/) and the harness side (the rest, tests left out). */
const sideOf = (f) => (/^test\//.test(f) ? null : /^(core\/)?board\//.test(f) ? "board" : "harness");

/**
 * The done fix lines with no repair event, oldest first: [{ code, line, version, at, area, fixes, why, files }].
 * `areas` ({ <code>: { area, fixes? } }, the PM's checked table) wins; else the area is proposed from the merge's
 * changed lines (board/ and core/board/ against the rest), to be checked: what broke decides, not which files the fix
 * touched. `version` is the tagged release that holds it, or null; `at` its merge's time, else its release's.
 */
export function pastRepairs(src, areas = {}) {
  const wins = windows(src.releases), out = [];
  for (const l of [...src.lines].reverse()) {
    if (kindOf(l.text) !== "fix") continue;
    const code = doneCode(l.text);
    if (code && src.events.some(e => e.kind === "repair" && e.code === code)) continue;
    const w = wins.find(x => cardsOf(x, [l]).some(c => c.line === l.text));
    const m = code && src.merges.find(x => x.codes.includes(code));
    const sides = { board: 0, harness: 0 };
    for (const f of m?.files ?? []) { const s = sideOf(f.path); if (s) sides[s] += f.lines; }
    const given = code && areas[code];
    const area = given?.area ?? (m ? (sides.board > sides.harness ? "board" : "harness") : null);
    out.push({ code, line: l.text, version: w?.version ?? null, at: m?.at ?? w?.to ?? null, area, fixes: given?.fixes ?? null,
      why: given ? "checked" : m ? `proposed: board ${sides.board} lines, harness ${sides.harness}` : "no merge found", files: sides });
  }
  return out;
}

/* ---------------- reading a project ---------------- */

const lines = (file) => {
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return []; }
  const out = [];
  for (const l of text.split("\n")) { if (!l) continue; try { out.push(JSON.parse(l)); } catch {} }
  return out;
};

/** Files a merge's size leaves out: lockfiles, images, captures. */
const NOT_SIZE = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|[^/]+\.lock)$|\.(png|jpe?g|gif|webp|avif|ico|svg)$|(^|\/)captures?\/|-snapshots\//i;

/** Main's merges, newest first: [{ hash, at, codes, size, files: [{ path, lines }] }]; `codes` its subject's final
 *  parenthetical's, `size` its added + removed lines against its first parent, without NOT_SIZE files or binaries.
 *  `files: false` (T374) skips the diffs: { hash, at, codes } only, one git call. */
export function mergesOf(root, { files: sized = true } = {}) {
  const git = (...a) => { try { return execFileSync("git", ["-C", root, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 }); } catch { return ""; } };
  return git("log", "--first-parent", "--merges", "--format=%H%x09%aI%x09%s", "main").split("\n").filter(Boolean).map(l => {
    const [hash, at, subject] = l.split("\t");
    if (!sized) return { hash, at: new Date(at).toISOString(), codes: finalCodes(undash(subject)) };
    const files = [];
    for (const r of git("diff", "--numstat", "--no-renames", `${hash}^1`, hash).split("\n").filter(Boolean)) {
      const [a, d, p] = r.split("\t");
      if (a === "-" || NOT_SIZE.test(p)) continue;
      files.push({ path: p, lines: Number(a) + Number(d) });
    }
    return { hash, at: new Date(at).toISOString(), codes: finalCodes(undash(subject)), size: files.reduce((n, f) => n + f.lines, 0), files };
  });
}

/** When the project began: its first commit on main (ISO), or null. */
export function projectStart(root) {
  try { return new Date(execFileSync("git", ["-C", root, "log", "--reverse", "--format=%aI", "--max-parents=0", "main"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n")[0].trim()).toISOString(); } catch { return null; }
}

/** The harness's own inbox file: bench-later.mjs's BENCH_INBOX (not imported: it would load heavy.mjs here; a test holds the two equal). */
export const BENCH_INBOX = "bench.jsonl";
/** tool-guard.mjs's REVIEWER_INBOX (T596): the reviewer comparisons, the harness's too (a test holds the two equal). */
export const REVIEWER_INBOX = "reviewer.jsonl";
/** kept-asks.mjs's KEPT_INBOX (T936): the merge questions kept back that never went up, the harness's too (a test holds the two equal). */
export const KEPT_INBOX = "kept.jsonl";
/** The members' inbox lines in folder `dir`, each with `who` (its file's name). The harness's own file (bench.jsonl, a
 *  later bench's lines for the PM: bench-later.mjs) isn't a member's and is left out (T528). */
export function inboxOf(dir) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith(".jsonl") && f !== BENCH_INBOX && f !== REVIEWER_INBOX && f !== KEPT_INBOX); } catch {}
  return files.flatMap(f => lines(`${dir}/${f}`).map(l => ({ ...l, who: f.slice(0, -6) })));
}

/** Everything snapshot reads, for project paths `p` (projectPaths). */
export async function sourcesFor(p) {
  const { completedFor, gitFor, readStats } = await import("./board/completed.mjs");
  const { readLedger } = await import("./ledger.mjs");
  const git = gitFor(p.project);
  const inbox = inboxOf(p.inbox);
  const bell = lines(p.bell);
  const start = projectStart(p.project);
  // the looks known to have carried a branch: the look heads (looks.mjs) and the merge heads (answer keeps them)
  const { STATE, stateFor } = await import("./paths.mjs");
  const lookBranches = new Set([...Object.keys(readJson(STATE + "/look-heads.json", {})), ...Object.values(readJson(STATE + "/merge-heads.json", {})).map(h => h?.id)].filter(x => /^L/.test(x ?? "")));
  return {
    releases: readJson(p.data + "/releases.json", []),
    lines: completedFor(p, git, readJson(p.ids, {}).done ?? {}).lines,
    bell, bellStart: bell.map(b => b.at).filter(Boolean).sort()[0] ?? null,
    ledger: ledgerEntries(readLedger(p.ledger), bell),
    inbox, events: lines(eventsFile(p.data)),
    // T631: each card's members' tokens on agy added (Gemini's cost unknown)
    stats: withAgy(readStats(p.data + "/stats"), agyCardTokens(`${stateFor(p.name)}/agy`)),
    merges: mergesOf(p.project),
    pmCost: readJson(pmCostFile(p.data), null),
    taken: readJson(p.taken, []), lookBranches, categories: readCategories(p.data),
    start,
    // heavy's times (T340): every run this project booked, and the command that's its whole suite
    runs: lines(`${stateFor(p.name)}/heavy-times.jsonl`), suite: p.config.suite || "pnpm test",
    // T533: the landing queue's whole run books its fast checks before the suite, in one command
    fast: typeof p.config.fastChecks === "string" ? p.config.fastChecks : "",
    // the sessions' log (T376): slot-task (a card's start) and slot-exit-undone
    agents: lines(`${stateFor(p.name)}/agents.jsonl`),
    testScript: readJson(p.project + "/package.json", {})?.scripts?.test ?? null,
  };
}

/** A snapshot's path in data folder `dataDir`. */
export const snapshotFile = (dataDir, version) => `${dataDir}/metrics/${version}.json`;

/**
 * At `release tagged`: banks the PM's cost (the new window too), then writes `version`'s snapshot. Never throws: the
 * release is already tagged, so a failure prints one line. Returns the snapshot, or null.
 */
export async function writeSnapshot(p, version) {
  try {
    const src0 = await sourcesFor(p);
    await bankFor(p, { start: src0.start });
    const src = { ...src0, pmCost: readJson(pmCostFile(p.data), null) };
    const w = windows(src.releases).find(x => x.version === version);
    if (!w) throw new Error(`${version} isn't tagged in releases.json`);
    const s = snapshot(w, src);
    writeJson(snapshotFile(p.data, version), s);
    return s;
  } catch (e) {
    console.error(`metrics: no snapshot for ${version} (${e instanceof Error ? e.message : e})`);
    return null;
  }
}

/**
 * Of `versions`, those whose banked PM-cost window or written snapshot doesn't match its window in `releases` (from and
 * to), or is missing (T347): what `release redate` rebuilds.
 */
export function staleWindows(p, releases, versions) {
  const bank = readJson(pmCostFile(p.data), null)?.windows ?? {};
  const wins = windows(releases);
  const off = (x, w) => !x || x.from !== w.from || x.to !== w.to;
  return versions.filter(v => {
    const w = wins.find(x => x.version === v);
    return w && (off(bank[v], w) || off(readJson(snapshotFile(p.data, v), null), w));
  });
}

/**
 * At `release redate` (T347): `versions`' PM-cost windows dropped and banked again for their dates now, then each one's
 * snapshot written as writeSnapshot writes it. No other window or snapshot is touched. Throws (the caller reports it).
 */
export async function rebuildWindows(p, versions) {
  const src0 = await sourcesFor(p);
  await bankFor(p, { start: src0.start, only: versions });
  const src = { ...src0, pmCost: readJson(pmCostFile(p.data), null) };
  const wins = windows(src.releases);
  return versions.map(v => {
    const w = wins.find(x => x.version === v);
    if (!w) throw new Error(`${v} isn't tagged in releases.json`);
    const s = snapshot(w, src);
    writeJson(snapshotFile(p.data, v), s);
    return s;
  });
}

/* ---------------- watching whether each change helps (T374, D-T374) ---------------- */

const DAY = 86_400_000;
/** Under this many events in either week, a result is "too few to tell" (the designer: "anything under 10 a week"). */
export const WATCH_MIN_EVENTS = 10;
/** Within this share either way, "same". */
export const WATCH_SAME = 0.2;
/** heavy's kinds that are checks (a line with no kind is an old suite); captures, builds and benches aren't. */
const isCheck = (r) => r.kind === undefined || r.kind === "suite" || r.kind === "repeat";

/** A signal's name in WATCH_SIGNALS and its word: "back conflict" → ["back", "conflict"]. */
const signalParts = (signal) => {
  const s = String(signal);
  if (Object.hasOwn(WATCH_SIGNALS, s)) return [s, null];
  const i = s.lastIndexOf(" ");
  return [s.slice(0, i), s.slice(i + 1)];
};

/**
 * Signal `signal`'s count in the time `inside` (a test on an ISO time), from `src` ({ events, runs }): { events, value,
 * since }. `events` is how many things it counted (what "too few" is judged on), `value` the number compared (a count,
 * minutes, or for the answer time the median), `since` when its recording began (a week before that can't be read).
 */
export function signalIn(signal, src, inside) {
  const [name, arg] = signalParts(signal);
  const ev = (kind, ok = () => true) => (src.events ?? []).filter(e => e?.kind === kind && ok(e));
  const count = (xs, since) => ({ events: xs.filter(e => inside(e.at)).length, value: xs.filter(e => inside(e.at)).length, since });
  const runs = (src.runs ?? []).filter(r => r?.at);
  if (name === "refused") return count(ev("refused", e => !arg || e.rule === arg), firstAt(ev("refused"), () => true));
  if (name === "back") return count(ev("back", e => !arg || e.why === arg), firstAt(ev("back"), e => !arg || !!e.why) ?? RECORDED_SINCE.answered);
  if (name === "repair") return count(ev("repair", e => !arg || e.area === arg), firstAt(ev("repair"), () => true));
  if (name === "incident") return count(ev("incident", e => !arg || incidentType(e) === arg), firstAt(ev("incident"), () => true) ?? RECORDED_SINCE.incidents);
  if (name === "rerun-pass") return count(markRerunPasses(runs).filter(r => r.rerunPass), firstAt(runs, r => !!r.tree));
  if (name === "check minutes") {
    const mine = runs.filter(r => isCheck(r) && inside(r.at));
    return { events: mine.length, value: round(mine.reduce((n, r) => n + (Number.isFinite(r.runSecs) ? r.runSecs : Number.isFinite(r.secs) ? r.secs : 0), 0) / 60, 1), since: firstAt(runs, () => true) };
  }
  if (name === "answered minutes") {
    const all = ev("answered", e => !!e.asked);
    const mine = all.filter(e => inside(e.answered ?? e.at));
    const waits = mine.map(e => (Date.parse(e.answered ?? e.at) - Date.parse(e.asked)) / 60_000).filter(Number.isFinite);
    return { events: waits.length, value: waits.length ? round(median(waits), 1) : null, since: firstAt(all, () => true) };
  }
  throw new Error(`${signal} isn't a signal`);
}

/**
 * The week before and after change `w` ({ code, signal, merged }) at `now` (ms), from `src` ({ events, runs, merges,
 * agents, pmLines? }): { code, signal, merged, result, why?, before, after, cardHours, pmReplies }. The week before is
 * the WATCH_DAYS before the merge, the week after the WATCH_DAYS after it (the merge itself in neither). Each week: {
 * events, cards, value, rate }, `cards` the cards merged on main in it and `rate` the value per card (the answer
 * time's median is its own rate). `result` is "waiting" until the week after is over; then, of the rates: "too few"
 * when the week before starts before the signal was recorded, a week has no merged card, or either week holds fewer
 * than WATCH_MIN_EVENTS; "same" within WATCH_SAME either way (or none in both); else "better" or "worse" (each signal
 * counts a problem: lower is better). Beside it, the check that fewer rounds didn't cost more time: the median card
 * time (first slot-task to merge, hours) and PM replies per card (null without `pmLines`), each week.
 */
export function watchResult(w, src, now = Date.now()) {
  const m = Date.parse(w.merged), span = WATCH_DAYS * DAY;
  const head = { code: w.code, signal: w.signal, merged: w.merged };
  if (!Number.isFinite(m)) return { ...head, result: "too few", why: "no merge time" };
  if (now < m + span) return { ...head, result: "waiting", due: new Date(m + span).toISOString() };
  const perCard = WATCH_SIGNALS[signalParts(w.signal)[0]]?.perCard !== false;
  const weeks = { before: [m - span, m], after: [m, m + span] };
  const inWeek = ([a, b], before) => (at) => { const t = Date.parse(at ?? ""); return before ? t >= a && t < b : t > a && t <= b; };
  const merges = (src.merges ?? []).filter(x => x.codes?.length);
  const side = (k) => {
    const inside = inWeek(weeks[k], k === "before");
    const s = signalIn(w.signal, src, inside);
    const ms = merges.filter(x => inside(x.at));
    const codes = [...new Set(ms.flatMap(x => x.codes))];
    const rate = s.value === null ? null : perCard ? (codes.length ? round(s.value / codes.length) : null) : s.value;
    // card time: each card's first slot-task to its merge
    const hours = [];
    for (const x of ms) for (const c of x.codes) {
      const t = firstAt(src.agents, a => a.event === "slot-task" && branchCodes(a.branch)[0] === c);
      if (t && Date.parse(t) <= Date.parse(x.at)) hours.push((Date.parse(x.at) - Date.parse(t)) / 3_600_000);
    }
    const replies = src.pmLines ? replyIds(src.pmLines.filter(l => inside(l.timestamp))).size : null;
    return { week: { events: s.events, cards: codes.length, value: s.value, rate }, since: s.since, hours: hours.length ? round(median(hours), 1) : null,
      replies: replies === null || !codes.length ? null : round(replies / codes.length, 1) };
  };
  const b = side("before"), a = side("after");
  const out = { ...head, before: b.week, after: a.week, cardHours: { before: b.hours, after: a.hours }, pmReplies: { before: b.replies, after: a.replies } };
  const few = (why) => ({ ...out, result: "too few", why });
  if (!b.since || Date.parse(b.since) > weeks.before[0]) return few(b.since ? `not recorded before ${b.since.slice(0, 10)}` : "never recorded");
  if (perCard && (!b.week.cards || !a.week.cards)) return few("no card merged in a week");
  const least = Math.min(b.week.events, a.week.events);
  if (least < WATCH_MIN_EVENTS) return few(`${least} events in the week ${b.week.events <= a.week.events ? "before" : "after"}, under ${WATCH_MIN_EVENTS}`);
  if (b.week.rate === null || a.week.rate === null) return few("none in a week");
  const was = b.week.rate, is = a.week.rate;
  const result = was === 0 ? (is === 0 ? "same" : "worse") : Math.abs(is - was) / was <= WATCH_SAME ? "same" : is > was ? "worse" : "better";
  return { ...out, result };
}

/** A result in words: "T374 back conflict: worse, 0.5/card before (6 in 12 cards), 1.1/card after (11 in 10 cards);
 *  card time 3.1 h → 4 h; PM replies 40 → 38 per card". */
export function watchWords(r) {
  if (r.result === "waiting") return `${r.code} ${r.signal}: still waiting (its week is up ${String(r.due).slice(0, 10)})`;
  const perCard = WATCH_SIGNALS[signalParts(r.signal)[0]]?.perCard !== false;
  const unit = r.signal === "check minutes" ? " min" : r.signal === "answered minutes" ? " min" : "";
  const week = (x, k) => !x ? `n/a ${k}` : perCard
    ? `${x.rate ?? "n/a"}${unit}/card ${k} (${r.signal === "check minutes" ? `${x.value} min, ${x.events} runs` : x.events} in ${x.cards} card${x.cards === 1 ? "" : "s"})`
    : `${x.value ?? "n/a"}${unit} median ${k} (${x.events} answers)`;
  const n = (x) => (x === null || x === undefined ? "n/a" : x);
  const hours = (x) => (x === null || x === undefined ? "not known" : `${x} h`);
  const time = !r.cardHours || (hours(r.cardHours.before) === "not known" && hours(r.cardHours.after) === "not known") ? "card time not known" : `card time ${hours(r.cardHours.before)} → ${hours(r.cardHours.after)}`;
  const beside = r.cardHours ? `; ${time}; PM replies ${n(r.pmReplies?.before)} → ${n(r.pmReplies?.after)} per card` : "";
  return `${r.code} ${r.signal}: ${r.result}${r.why ? ` (${r.why})` : ""}, ${week(r.before, "before")}, ${week(r.after, "after")}${beside}`;
}

/** What the comparison reads for project paths `p`, the PM's transcripts left out (watchPmLines adds them): { events,
 *  runs, merges, agents }. One git call, no diffs. */
export async function watchSources(p) {
  const { stateFor } = await import("./paths.mjs");
  return { events: readEvents(p.data), runs: lines(`${stateFor(p.name)}/heavy-times.jsonl`), merges: mergesOf(p.project, { files: false }), agents: lines(`${stateFor(p.name)}/agents.jsonl`) };
}
/** `src` with the PM's transcript replies since `since` (ms) as `pmLines`. */
export async function watchPmLines(src, p, since) {
  const { lines: l } = await pmLines(pmDir(p.project), { since });
  return { ...src, pmLines: l };
}

/**
 * The check-in's step (T374): every watched change whose week is up and whose result isn't kept yet is compared, each
 * result kept as a `watch-result` event, so each is shown once. Returns the results; [] at once when none is due (a read
 * of the log only). Never throws: the check-in goes on, and one line says why.
 */
export async function runDueWatches(p, now = Date.now()) {
  try {
    const due = dueWatches(readEvents(p.data), now);
    if (!due.length) return [];
    let src = await watchSources(p);
    src = await watchPmLines(src, p, Math.min(...due.map(d => Date.parse(d.merged))) - WATCH_DAYS * DAY);
    const out = [];
    for (const d of due) {
      const r = watchResult(d, src, now);
      // another check-in may have kept it meanwhile: shown once
      if (dueWatches(readEvents(p.data), now).some(x => x.code === d.code && x.signal === d.signal) && append(p.data, { kind: "watch-result", ...r })) out.push(r);
    }
    return out;
  } catch (e) {
    console.error(`metrics: watched changes not compared (${e instanceof Error ? e.message : e})`);
    return [];
  }
}

/**
 * The Changes block of `metrics show` (T374): each card merged in window `w` with its watched signal and its result,
 * the kept one, else worked out now (not kept: the check-in keeps them). [{ code, rows: [result] }] for the watched
 * cards, and `unwatched`: the codes with no Watch line.
 */
export function changesOf(w, src, now = Date.now()) {
  const codes = [...new Set(cardsOf(w, src.lines).map(c => c.code).filter(Boolean))];
  const events = src.events ?? [];
  const watched = [], unwatched = [];
  for (const code of codes) {
    const e = events.filter(x => x.kind === "watch" && x.code === code).at(-1);
    if (!e?.signals?.length) { unwatched.push(code); continue; }
    watched.push({ code, rows: e.signals.map(signal => events.filter(x => x.kind === "watch-result" && x.code === code && x.signal === signal).at(-1)
      ?? watchResult({ code, signal, merged: e.merged ?? e.at }, src, now)) });
  }
  return { watched, unwatched };
}

/** The Changes block's lines (T374). */
export function changeRows({ watched, unwatched }) {
  return [...watched.flatMap(c => c.rows.map(watchWords)), ...(unwatched.length ? [`no Watch line: ${unwatched.join(", ")}`] : [])];
}

/* ---------------- deltas, for the PM's review ---------------- */

/** The headline numbers: [label, path, down-is-good]. */
export const HEADLINE = [
  ["merged cards", "cards.merged", false], ["first-pass rate", "cards.firstPass", false],
  ["your answers per card", "perCard.answered", true], ["your minutes per card", "perCard.minutes", true],
  ["breakages per card", "perCard.breakages", true], ["$ per card", "perCard.usd", true], ["Needs work", "you.needsWork", true],
];
const at = (s, path) => path.split(".").reduce((o, k) => (o == null ? null : o[k]), s);

/** `s`'s headline numbers against `prev` and `first` (snapshots, either may be null): one line each, "n (prev → Δ,
 *  first → Δ)". A release with fewer than 3 merged cards is shown, not compared. */
export function deltas(s, prev, first) {
  const cmp = (o) => o && o.cards?.merged >= 3 && s.cards?.merged >= 3 ? o : null;
  const d = (now, then) => (now === null || then === null || then === undefined ? "n/a" : `${now - then >= 0 ? "+" : ""}${round(now - then)}`);
  return HEADLINE.map(([label, path]) => {
    const now = at(s, path), p = cmp(prev), f = cmp(first);
    // breakages are counted differently from v 2 (T376): a v 1 snapshot's aren't compared with them
    const then = (o) => (path === "perCard.breakages" && ((o.v ?? 1) < 2) !== ((s.v ?? 1) < 2) ? null : at(o, path));
    const parts = [p && `${p.version} ${d(now, then(p))}`, f && f !== p && `${f.version} ${d(now, then(f))}`].filter(Boolean);
    return `${label}: ${now ?? "n/a"}${parts.length ? ` (vs ${parts.join(", ")})` : ""}`;
  });
}

/* ---------------- the CLI ---------------- */

const money = (n) => (n === null || n === undefined ? "unknown" : "$" + n.toFixed(2));
const short = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

const line = (s) => {
  const n = (x) => (x === null || x === undefined ? "null" : x);
  return `${s.version}: ${s.cards.merged} merged (${n(s.cards.feature)} feature, ${n(s.cards.fix)} fix), first pass ${n(s.cards.firstPass)}, size ${n(s.cards.sizeMedian)}`
    + ` · you ${n(s.you.answered)} answers (${n(s.you.needsWork)} Needs work), ${n(s.you.minutes)} min`
    + ` · repairs ${shownAreas(s.breakages).map(a => `${n(s.breakages[a].repairs)} ${a}`).join(", ")}`
    + (s.v >= 2 ? ` (breakages ${shownAreas(s.breakages).map(a => n(s.breakages[a].breaks)).join(", ")})` : "")
    + ` · incidents ${shownAreas(s.breakages).map(a => n(s.breakages[a].incidents)).join(", ")}`
    + ` · PM ${money(s.cost.pm?.usd)}, members ${money(s.cost.members?.usd)}, ${money(s.perCard.usd)}/card`
    + ` · suite ${s.suite?.avgSecs == null ? "null" : `${s.suite.avgSecs}s (${s.suite.runs} runs)`}`
    + (s.v >= 2 ? ` · refusals ${n(s.perCard.refusals)}/card, send-backs ${n(s.perCard.sendBacks)}/card, checks ${n(s.perCard.checkMin)} min/card, card time ${n(s.cardTime?.medianHours)} h` : "")
    + (s.partial.length ? `\n    partial: ${s.partial.join(", ")}` : "");
};

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const { projectPaths, needProject, PROJECT } = await import("./paths.mjs");
  needProject();
  const p = projectPaths(PROJECT);
  if (cmd === "bank") {
    const r = await bankFor(p, { start: projectStart(p.project) });
    console.log(`PM cost: ${r.changed.length ? `banked ${r.changed.join(", ")}` : "nothing new"} in ${pmCostFile(p.data)}`);
    for (const [v, c] of Object.entries(r.bank.windows)) console.log(`  ${v}: ${money(c.usd)}, ${short(c.out)} out, ${short(c.fresh)} fresh in, ${c.replies} replies, ${c.sessions} sessions${c.why ? ` (${c.partial ? "partial" : "no $"}: ${c.why})` : ""}`);
    return;
  }
  if (cmd === "show") {
    const want = args[0];
    if (!want) throw new Error("usage: ringmaster metrics show <version>");
    const src = await sourcesFor(p);
    const wins = windows(src.releases);
    const i = wins.findIndex(w => w.version === want || w.version === "v" + want);
    if (i < 0) throw new Error(`${want} isn't a tagged release (releases.json)`);
    const get = (w) => readJson(snapshotFile(p.data, w.version), null) ?? snapshot(w, src);
    const written = fs.existsSync(snapshotFile(p.data, wins[i].version));
    const s = get(wins[i]);
    console.log(JSON.stringify(s, null, 2));
    if (!written) console.log(`(not written: computed now; ringmaster metrics backfill writes it)`);
    const rows = categoryRows(s);
    console.log(`\n${suiteLine(s)}`);
    const more = t376Rows(s);
    if (more.length) console.log(`\n${more.join("\n")}`);
    if (rows.length) console.log(`\nBy category:\n${rows.map(r => `  ${r}`).join("\n")}`);
    // T374: each change merged in it, with its watched signal and result; a due one not kept yet reads the PM's replies
    let ch = changesOf(wins[i], src);
    const unkept = ch.watched.flatMap(c => c.rows).filter(r => r.result !== "waiting" && !r.at);
    if (unkept.length) ch = changesOf(wins[i], await watchPmLines(src, p, Math.min(...unkept.map(r => Date.parse(r.merged))) - WATCH_DAYS * 86_400_000));
    console.log(`\nChanges (the week before each merge against the week after, per merged card):\n${changeRows(ch).map(r => `  ${r}`).join("\n") || "  none merged"}`);
    // "the first" is the first release that can be compared (3+ merged cards, merged known), not v0.1.0 as such
    const first = wins.slice(0, i).map(get).find(x => x.cards?.merged >= 3) ?? null;
    console.log(`\nAgainst the previous release and the first comparable one${first ? ` (${first.version})` : ""}:`);
    for (const l of deltas(s, i > 0 ? get(wins[i - 1]) : null, first)) console.log(`  ${l}`);
    return;
  }
  if (cmd === "backfill") {
    const dry = args.includes("--dry"), force = args.includes("--force");
    let src = await sourcesFor(p);
    if (!dry) { await bankFor(p, { start: src.start }); src = { ...src, pmCost: readJson(pmCostFile(p.data), null) }; }
    const wins = windows(src.releases);
    // a snapshot already written (at its tag, or by an earlier backfill) stays, unless --force; only its `suite` is
    // filled again from heavy's times (T340: the log began 2026-11-22, after the snapshots before it were written)
    const plan = wins.map(w => ({ w, kept: !force && fs.existsSync(snapshotFile(p.data, w.version)) }));
    const fresh = plan.filter(x => !x.kept).length;
    console.log(`${dry ? "Would write" : "Wrote"} ${fresh} snapshots${dry ? "" : ` to ${p.data}/metrics`}${fresh < wins.length ? `; ${wins.length - fresh} already written, kept (--force rewrites them), their suite filled` : ""}:`);
    for (const { w, kept } of plan) {
      const had = kept ? readJson(snapshotFile(p.data, w.version), null) : null;
      const s = kept ? fillSuite(had, w, src) : snapshot(w, src);
      const changed = !kept || JSON.stringify(s) !== JSON.stringify(had);
      if (!dry && changed) writeJson(snapshotFile(p.data, w.version), s);
      console.log(`  ${line(s)}${kept ? (changed ? "  (kept, suite filled)" : "  (kept)") : ""}`);
    }
    const left = pastRepairs(src);
    if (left.length) console.log(`${left.length} past fix lines have no repair event, so their releases' repairs are partial: ringmaster metrics repairs`);
    return;
  }
  if (cmd === "repairs") {
    const ai = args.indexOf("--areas");
    const areas = ai >= 0 ? JSON.parse(fs.readFileSync(args[ai + 1], "utf8")) : {};
    const src = await sourcesFor(p);
    const rows = pastRepairs(src, areas);
    console.log(`| Card | Release | Area | Fixes | Why | Line |\n|---|---|---|---|---|---|`);
    for (const r of rows) console.log(`| ${r.code} | ${r.version ?? "unreleased"} | ${r.area ?? "?"} | ${r.fixes ?? ""} | ${r.why} | ${String(r.line).replace(/\|/g, "\\|")} |`);
    if (!args.includes("--write")) { console.log(`\n${rows.length} fix lines with no repair event (dry run; --write logs them)`); return; }
    const bad = rows.filter(r => !r.code || !AREAS.includes(r.area) || r.why !== "checked");
    if (bad.length) throw new Error(`not written: every line needs a checked area in --areas first (${bad.map(r => r.code ?? r.line.slice(0, 30)).join(", ")})`);
    for (const r of rows) append(p.data, { ...repairEvent(r.line, r.code, { area: r.area, fixes: r.fixes ?? undefined }), at: r.at ?? new Date().toISOString(), backfill: true });
    console.log(`\nLogged ${rows.length} repair events in ${eventsFile(p.data)}`);
    return;
  }
  console.error("usage: ringmaster metrics bank | show <v> | backfill [--dry] [--force] | repairs [--areas <json>] [--write]");
  process.exit(2);
}
if (isMain(import.meta.url)) main().catch(e => { console.error(`ringmaster metrics: ${e.message}`); process.exit(1); });
