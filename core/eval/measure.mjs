// What one eval run measured, from the scratch project's own files (T183): its transcripts (the PM's and its member's:
// $ and guard refusals), its metrics events (send-backs) and the stub designer's log (interventions). T461: the PM's own
// work apart (pmMeasures: its turns, its wakes by trigger, its tokens and $) and the members' tokens and $ (teamMeasures).
// The transcripts stay in Claude's folder after the scratch project is removed (~/.claude/projects/<the run's trees>).
// T470: both sides also give their $ per model, their $ by token kind, the same replies priced as all Opus, the context
// each reply read (median and p90) and what their main threads ran on (stats.ranOn): see sideMeasures.
import fs from "node:fs";
import path from "node:path";
import { measure, PRICES, ranOn, replyCost, sessions, transcriptDir } from "../stats.mjs";
import { eventsFile } from "../metrics-events.mjs";
import { WAKES, wakeOf } from "../metrics.mjs";

/** A tool result or prompt that is a guard's refusal: a PreToolUse hook's denial (the tool guard, pm-guard's tool
 *  checks) or a Stop hook's block (pm-guard's turn checks, the member's Stop hook). */
const REFUSAL = /^(PreToolUse:\S+ hook error:|Stop hook feedback:)/;

const texts = (l) => {
  const c = l?.message?.content;
  if (typeof c === "string") return [c];
  if (!Array.isArray(c)) return [];
  return c.flatMap(b => (b?.type === "text" ? [b.text] : b?.type === "tool_result" ? (typeof b.content === "string" ? [b.content] : (b.content ?? []).filter(x => x?.type === "text").map(x => x.text)) : []));
};

/** Guard refusals in transcript lines between `from` and `to` (ms). */
export function refusals(lines, from = -Infinity, to = Infinity) {
  let n = 0;
  for (const l of lines) {
    if (l.type !== "user") continue;
    const t = Date.parse(l.timestamp ?? "");
    if (!(t >= from && t <= to)) continue;
    for (const s of texts(l)) if (REFUSAL.test(String(s).trimStart())) n++;
  }
  return n;
}

/** The transcript folders of every tree under `dir` (the scratch root: its project, its members' worktrees). */
export function dirsUnder(dir, root) {
  const at = transcriptDir(dir, root), name = path.basename(at);
  try { return fs.readdirSync(path.dirname(at)).filter(d => d === name || d.startsWith(name + "-")).map(d => `${path.dirname(at)}/${d}`); } catch { return []; }
}

/** $ and refusals over every session in the transcript folders of `trees` (the scratch project, its members' trees),
 *  or in the folders `dirs` given. */
export function transcriptMeasures(trees, { from, to, root, dirs } = {}) {
  let usd = 0, refused = 0, unknown = false;
  const a = Date.parse(from), b = Date.parse(to);
  for (const d of dirs ?? trees.map(t => transcriptDir(t, root))) {
    for (const s of sessions(d)) {
      const m = measure(s.lines, { from: a, to: b });
      if (m.cost === null) unknown = true; else usd += m.cost;
      refused += refusals(s.lines, a, b);
    }
  }
  const known = Math.round(usd * 100) / 100;
  return { usd: unknown ? null : known, known, refusals: refused };
}

/** Tokens as the eval counts them: `in` every prompt token read (input, cache write and cache read), `out` the output. */
export const tokensOf = (t) => ({ in: (t.input ?? 0) + (t.cacheWrite ?? 0) + (t.cacheRead ?? 0), out: t.output ?? 0 });

/** The token kinds a run's $ is split by (T470), and the PRICES rates each one is priced at. */
export const KINDS = { output: ["output"], cacheWrite: ["write5m", "write1h"], cacheRead: ["read"], input: ["input"] };
export const OPUS = "claude-opus-5-5";
const RATES = ["input", "output", "write5m", "write1h", "read"];
/** PRICES with every rate but `kind`'s at 0 (the fast multiplier and the long-prompt tier's threshold kept), so
 *  stats.replyCost prices that kind alone, exactly as it prices the whole reply. */
const only = (kind) => Object.fromEntries(Object.entries(PRICES).map(([m, p]) => {
  const keep = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, RATES.includes(k) && !KINDS[kind].includes(k) ? 0 : v]));
  return [m, { ...keep(p), ...(p.over ? { over: keep(p.over) } : {}) }];
}));
const KIND_PRICES = Object.fromEntries(Object.keys(KINDS).map(k => [k, only(k)]));

/** The value at quantile `q` of the numbers (nearest rank), or null for none: p90 is quantile(xs, 0.9). */
export function quantile(xs, q) {
  const v = xs.filter(x => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  return v.length ? v[Math.max(0, Math.ceil(q * v.length) - 1)] : null;
}
const median = (xs) => { const v = [...xs].sort((a, b) => a - b), m = v.length >> 1; return !v.length ? null : v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const cents = (n) => (n === null ? null : Math.round(n * 100) / 100);

/** The replies in `lines` between `a` and `b` (ms), each once (its last line: the final usage), as stats.measure reads
 *  them: { message, side } (`side` a sub-agent's reply, isSidechain). */
function replies(lines, a, b) {
  const out = new Map();
  for (const l of lines) {
    const m = l.message, t = Date.parse(l.timestamp ?? "");
    if (l.type !== "assistant" || !m?.usage || !m.model || m.model === "<synthetic>" || !(t >= a && t <= b)) continue;
    out.set(m.id ?? l.uuid, { message: m, side: !!l.isSidechain });
  }
  return [...out.values()];
}

/**
 * One side's spend (the PM's or the members') over the sessions given, between `from` and `to`: { in, out, usd,
 * models, kinds, opusUsd, context, ran }. `models` stats.measure's split, { <model>: { usd, in, out } }; `kinds` the $
 * by token kind (KINDS), summing to `usd`; `opusUsd` the same replies priced as Opus (model mix taken out); `context`
 * { median, p90, replies }, the prompt each main-thread reply read (input + cache read + cache write), sub-agents'
 * replies left out as stats.mjs's context per reply leaves them (their $ is counted); `ran` the main threads' models and efforts (stats.ranOn). A $ is null when a reply's model
 * isn't priced.
 */
export function sideMeasures(all, { from, to }) {
  const a = Date.parse(from), b = Date.parse(to);
  let usd = 0, tin = 0, tout = 0, opus = 0;
  const models = {}, kinds = Object.fromEntries(Object.keys(KINDS).map(k => [k, 0])), ctx = [], ran = { models: {}, efforts: {} };
  for (const s of all) {
    const m = measure(s.lines, { from: a, to: b });
    usd = m.cost === null || usd === null ? null : usd + m.cost;
    const t = tokensOf(m.tokens);
    tin += t.in; tout += t.out;
    for (const [id, x] of Object.entries(m.models)) {
      const k = (models[id] ??= { usd: 0, in: 0, out: 0 }), xt = tokensOf(x.tokens);
      k.usd = x.cost === null || k.usd === null ? null : k.usd + x.cost;
      k.in += xt.in; k.out += xt.out;
    }
    for (const { message: r, side } of replies(s.lines, a, b)) {
      const u = r.usage;
      if (!side) ctx.push((u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0));
      for (const k of Object.keys(KINDS)) { const c = replyCost(r.model, u, KIND_PRICES[k]); kinds[k] = c === null || kinds[k] === null ? null : kinds[k] + c; }
      const o = replyCost(OPUS, u);
      opus = o === null || opus === null ? null : opus + o;
    }
    const r = ranOn(s.lines, { from: a, to: b });
    for (const [k, n] of Object.entries(r.models)) ran.models[k] = (ran.models[k] ?? 0) + n;
    for (const [k, n] of Object.entries(r.efforts)) ran.efforts[k] = (ran.efforts[k] ?? 0) + n;
  }
  for (const k of Object.values(models)) k.usd = cents(k.usd);
  for (const k of Object.keys(kinds)) kinds[k] = cents(kinds[k]);
  return { in: tin, out: tout, usd: cents(usd), models, kinds, opusUsd: cents(opus), context: { median: median(ctx), p90: quantile(ctx, 0.9), replies: ctx.length }, ran };
}

/**
 * The PM's work in its transcript folder `dir` (the scratch project's) between `from` and `to`: { turns, wakes, in, out,
 * usd, … sideMeasures }. `turns` its own replies (assistant calls, each message id once; its sub-agents' left out),
 * `wakes` the prompts that started its turns by trigger (metrics.mjs WAKES), the rest everything it spent, its
 * sub-agents (the reviewer) included.
 */
export function pmMeasures(dir, { from, to }) {
  const a = Date.parse(from), b = Date.parse(to);
  const turns = new Set(), wakes = Object.fromEntries(WAKES.map(k => [k, 0]));
  const all = sessions(dir);
  for (const s of all) {
    for (const l of s.lines) {
      const at = Date.parse(l.timestamp ?? "");
      if (!(at >= a && at <= b) || l.isSidechain) continue;
      if (l.type === "assistant" && l.message?.usage && l.message.model && l.message.model !== "<synthetic>") turns.add(l.message.id ?? l.uuid);
      const w = wakeOf(l);
      if (w) wakes[w]++;
    }
  }
  return { turns: turns.size, wakes, ...sideMeasures(all, { from, to }) };
}

/** The members' spend over the transcript folders `dirs` (the run's trees but the PM's): sideMeasures. */
export const teamMeasures = (dirs, { from, to }) => sideMeasures(dirs.flatMap(d => sessions(d)), { from, to });

const lines = (f) => {
  try { return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
};

/** Send-backs of `code` in the data folder's metrics events (`reply --back`, M2); the harness's rebase notices
 *  (`notice`) aren't send-backs (T467). */
export const backs = (dataDir, code) => lines(eventsFile(dataDir)).filter(e => e.kind === "back" && e.code === code && !e.notice).length;

/** The stub designer's log (stub.mjs): one line per answer, `intervention: true` for each it had to make up. */
export const interventions = (stubLog) => lines(stubLog).filter(e => e.intervention).length;
