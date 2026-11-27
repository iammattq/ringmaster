// What one eval run measured, from the scratch project's own files (T183): its transcripts (the PM's and its member's:
// $ and guard refusals), its metrics events (send-backs) and the stub designer's log (interventions).
import fs from "node:fs";
import path from "node:path";
import { measure, sessions, transcriptDir } from "../stats.mjs";
import { eventsFile } from "../metrics-events.mjs";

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

const lines = (f) => {
  try { return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
};

/** Send-backs of `code` in the data folder's metrics events (`reply --back`, M2). */
export const backs = (dataDir, code) => lines(eventsFile(dataDir)).filter(e => e.kind === "back" && e.code === code).length;

/** The stub designer's log (stub.mjs): one line per answer, `intervention: true` for each it had to make up. */
export const interventions = (stubLog) => lines(stubLog).filter(e => e.intervention).length;
