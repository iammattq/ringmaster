// What one eval run measured, from the scratch project's own files (T183): its transcripts (the PM's and its member's:
// $ and guard refusals), its metrics events (send-backs) and the stub designer's log (interventions). T461: the PM's own
// work apart (pmMeasures: its turns, its wakes by trigger, its tokens and $) and the members' tokens and $ (teamMeasures).
// The transcripts stay in Claude's folder after the scratch project is removed (~/.claude/projects/<the run's trees>).
import fs from "node:fs";
import path from "node:path";
import { measure, sessions, transcriptDir } from "../stats.mjs";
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

/**
 * The PM's work in its transcript folder `dir` (the scratch project's) between `from` and `to`: { turns, wakes, in, out,
 * usd }. `turns` its own replies (assistant calls, each message id once; its sub-agents' left out), `wakes` the prompts
 * that started its turns by trigger (metrics.mjs WAKES), `in`/`out` and `usd` everything it spent, its sub-agents (the
 * reviewer) included. `usd` null when a reply's model isn't priced.
 */
export function pmMeasures(dir, { from, to }) {
  const a = Date.parse(from), b = Date.parse(to);
  const turns = new Set(), wakes = Object.fromEntries(WAKES.map(k => [k, 0]));
  let usd = 0, tin = 0, tout = 0;
  for (const s of sessions(dir)) {
    const m = measure(s.lines, { from: a, to: b });
    usd = m.cost === null || usd === null ? null : usd + m.cost;
    const t = tokensOf(m.tokens);
    tin += t.in; tout += t.out;
    for (const l of s.lines) {
      const at = Date.parse(l.timestamp ?? "");
      if (!(at >= a && at <= b) || l.isSidechain) continue;
      if (l.type === "assistant" && l.message?.usage && l.message.model && l.message.model !== "<synthetic>") turns.add(l.message.id ?? l.uuid);
      const w = wakeOf(l);
      if (w) wakes[w]++;
    }
  }
  return { turns: turns.size, wakes, in: tin, out: tout, usd: usd === null ? null : Math.round(usd * 100) / 100 };
}

/** The members' tokens and $ over the transcript folders `dirs` (the run's trees but the PM's): { in, out, usd }. */
export function teamMeasures(dirs, { from, to }) {
  let usd = 0, tin = 0, tout = 0;
  for (const d of dirs) for (const s of sessions(d)) {
    const m = measure(s.lines, { from: Date.parse(from), to: Date.parse(to) });
    usd = m.cost === null || usd === null ? null : usd + m.cost;
    const t = tokensOf(m.tokens);
    tin += t.in; tout += t.out;
  }
  return { in: tin, out: tout, usd: usd === null ? null : Math.round(usd * 100) / 100 };
}

const lines = (f) => {
  try { return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
};

/** Send-backs of `code` in the data folder's metrics events (`reply --back`, M2). */
export const backs = (dataDir, code) => lines(eventsFile(dataDir)).filter(e => e.kind === "back" && e.code === code).length;

/** The stub designer's log (stub.mjs): one line per answer, `intervention: true` for each it had to make up. */
export const interventions = (stubLog) => lines(stubLog).filter(e => e.intervention).length;
